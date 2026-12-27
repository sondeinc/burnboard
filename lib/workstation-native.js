'use strict';

// Best-effort platform counters. Keep paths and arguments fixed and discard
// command output after extracting numeric measurements.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const run = promisify(execFile);

async function output(binary,args,timeout = 1500,maxBuffer = 8192) {
  try {
    const {stdout} = await run(binary,args,{timeout,killSignal:'SIGKILL',windowsHide:true,maxBuffer});
    return stdout;
  } catch { return ''; }
}

function macMemory(vm,swap,total) {
  const pageSize = Number(vm.match(/page size of (\d+) bytes/)?.[1]);
  const pages = key => Number(vm.match(new RegExp('Pages '+key+':\\s+(\\d+)'))?.[1]);
  const reclaimable = pageSize * (pages('free') + pages('inactive') + pages('speculative'));
  const result = {};
  if (reclaimable > 0 && reclaimable <= total) {
    result.ram = {used:total-reclaimable,total};
    result.available = true;
    result.estimated = true;
  }
  const bytes = key => {
    const m = swap.match(new RegExp(key+'\\s*=\\s*([0-9.]+)([KMGT])'));
    return m ? Math.round(Number(m[1])*1024**(' KMGT'.indexOf(m[2]))) : NaN;
  };
  const used = bytes('used'), capacity = bytes('total');
  if (Number.isFinite(capacity) && used >= 0 && used <= capacity) result.swap = {used,total:capacity};
  return result;
}

function gpu(busy) {
  return {busy, vram:null, temperature:null, watts:null};
}
function macGpus(text) {
  const devices = [];
  for (const line of text.split('\n')) {
    if (!line.includes('"PerformanceStatistics"')) continue;
    const match = line.match(/"Device Utilization %"\s*=\s*(\d+(?:\.\d+)?)(?=\s*[,}])/);
    if (match && Number(match[1]) <= 100) devices.push(gpu(Number(match[1])));
  }
  return devices;
}
async function mac(total) {
  const [vm,swap,io] = await Promise.all([
    output('/usr/bin/vm_stat',[]),
    output('/usr/sbin/sysctl',['-n','vm.swapusage']),
    output('/usr/sbin/ioreg',['-r','-c','IOAccelerator','-d','1','-l','-w','0'],2000,4*1024*1024),
  ]);
  return {...macMemory(vm,swap,total),gpus:macGpus(io)};
}

// Windows reports individual engine contributions. Sum within each engine,
// then use the busiest engine on each adapter. Never return instance labels.
function windowsGpus(csv) {
  const lines = csv.split(/\r?\n/).map(line=>line.trim()).filter(line=>line.startsWith('"'));
  if (lines.length < 2) return [];
  const [headers,values] = lines.slice(0,2).map(line=>line.slice(1,-1).split('","'));
  if (headers.length !== values.length) return [];
  const devices = new Map();
  for (const [index,key] of headers.entries()) {
    const match = key.match(/_(luid_0x[\da-f]+_0x[\da-f]+_phys_\d+)_eng_(\d+)_/i);
    if (!match || !values[index].trim()) continue;
    const pct = Number(values[index].replace(',','.'));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) continue;
    const [,device,id] = match;
    if (!devices.has(device)) devices.set(device,new Map());
    const engines = devices.get(device);
    engines.set(id,(engines.get(id) || 0) + pct);
  }
  return [...devices.values()].map(engines=>gpu(Math.min(100,Math.max(...engines.values()))));
}
async function windows() {
  if (!process.env.SystemRoot) return [];
  const binary = path.join(process.env.SystemRoot,'System32','typeperf.exe');
  const csv = await output(binary,['\\GPU Engine(*)\\Utilization Percentage','-sc','1'],3900,2*1024*1024);
  return windowsGpus(csv);
}
module.exports = { output, mac, windows, macGpus, macMemory, windowsGpus };
