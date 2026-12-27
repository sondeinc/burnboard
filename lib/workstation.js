'use strict';

// Only aggregate measurements leave this module.
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const native = require('./workstation-native');
const { setTimeout: delay } = require('node:timers/promises');

const linux = process.platform === 'linux';
const wsl = linux && os.release().toLowerCase().includes('microsoft');
const read = file => fs.readFile(file,'utf8').catch(() => '');
const mib = 1024 ** 2;
const rounded = n => Math.round(n * 10) / 10;

function number(text, limit = Infinity) {
  if (!text?.trim()) return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && n <= limit ? n : null;
}
function capacity(used,total) {
  return Number.isFinite(total) && total > 0 && Number.isFinite(used) && used >= 0 && used <= total
    ? { used, total } : null;
}
function memory(text) {
  const values = {};
  for (const line of text.split('\n')) {
    const [key, value, unit] = line.split(/[:\s]+/);
    if (unit === 'kB') values[key] = Number(value) * 1024;
  }
  const {MemTotal,MemAvailable,SwapTotal,SwapFree} = values;
  const ram = capacity(MemTotal - MemAvailable, MemTotal);
  return {
    ram:ram || capacity(os.totalmem() - os.freemem(), os.totalmem()),
    available:!!ram || process.platform === 'win32',
    swap:SwapTotal === 0 ? {used:0,total:0} : capacity(SwapTotal - SwapFree,SwapTotal),
  };
}

// Linux reports guest time twice. Count the first eight fields only, and
// keep time waiting for I/O separate from time executing work.
function counters(text, cpus) {
  const [key,...parts] = text.split('\n',1)[0].trim().split(/\s+/);
  if (key === 'cpu' && parts.length >= 8) {
    const times = parts.slice(0,8).map(Number);
    if (times.every(Number.isFinite)) return {
      source:'proc', total:times.reduce((a,b)=>a+b,0), idle:times[3], wait:times[4],
    };
  }
  const out = {source:'os', total:0, idle:0, wait:0};
  for (const {times} of cpus) {
    out.idle += times.idle;
    out.total += times.idle + times.user + times.nice + times.sys + times.irq;
  }
  return out;
}
function utilization(a,b) {
  const total = b.total - a.total, idle = b.idle - a.idle, wait = b.wait - a.wait;
  if (a.source !== b.source || total <= 0 || idle < 0 || wait < 0 || idle + wait > total)
    return {cpu:null, ioWait:null};
  return {cpu:rounded(100 * (total-idle-wait) / total), ioWait:b.source === 'proc' ? rounded(100 * wait / total) : null};
}

function nvidiaRows(text) {
  const rows = [];
  for (const line of text.trim().split('\n')) {
    const fields = line.split(',');
    if (fields.length !== 5) continue;
    const [busy,used,total,temperature,power] = fields;
    const usedMiB = number(used), totalMiB = number(total);
    const gpu = {
      busy:number(busy,100),
      vram:usedMiB === null ? null : capacity(usedMiB*mib,totalMiB*mib),
      temperature:number(temperature,200), watts:number(power),
    };
    if (Object.values(gpu).some(v => v !== null)) rows.push(gpu);
  }
  return rows;
}
async function nvidia() {
  const binary = wsl ? '/usr/lib/wsl/lib/nvidia-smi' : linux ? '/usr/bin/nvidia-smi'
    : process.platform === 'win32' && process.env.SystemRoot
      ? path.join(process.env.SystemRoot,'System32','nvidia-smi.exe') : null;
  if (!binary) return [];
  try {
    await fs.access(binary);
    const stdout = await native.output(binary, [
      '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw',
      '--format=csv,noheader,nounits',
    ]);
    return nvidiaRows(stdout);
  } catch { return []; }
}
async function drm() {
  if (!linux) return [];
  const cards = await fs.readdir('/sys/class/drm').catch(()=>[]);
  const rows = await Promise.all(cards.filter(name=>/^card\d+$/.test(name)).map(async name => {
    const base = '/sys/class/drm/' + name + '/device/';
    if ((await read(base+'vendor')).trim() !== '0x1002') return null;
    const [busy,used,total] = await Promise.all(['gpu_busy_percent','mem_info_vram_used','mem_info_vram_total']
      .map(key=>read(base+key)));
    const gpu = {busy:number(busy,100), vram:capacity(number(used),number(total)), temperature:null, watts:null};
    return gpu.busy !== null || gpu.vram ? gpu : null;
  }));
  return rows.filter(Boolean);
}
async function disk(dir) {
  try {
    const {blocks,bsize,bavail,bfree} = await fs.statfs(dir);
    const space = capacity((blocks-bfree)*bsize,blocks*bsize);
    return space && { ...space, free:bavail*bsize };
  } catch { return null; }
}

async function packageTemperature() {
  if (!linux || wsl) return null;
  const root = '/sys/class/hwmon/';
  const sensors = await fs.readdir(root).catch(()=>[]);
  for (const name of sensors) {
    const dir = root + name + '/';
    const files = await fs.readdir(dir).catch(()=>[]);
    for (const file of files.filter(f=>/^temp\d+_label$/.test(f))) {
      const label = (await read(dir+file)).trim();
      if (!/^(Package id \d+|Tctl|Tdie)$/.test(label)) continue;
      const value = number(await read(dir+file.replace('_label','_input')),150000);
      if (value !== null) return rounded(value/1000);
    }
  }
  return null;
}

function pressure(text) {
  const field = text.split('\n').find(line=>line.startsWith('some '))?.split(' ').find(s=>s.startsWith('avg10='));
  return number(field?.slice(6),100);
}

async function cpuSample() {
  const cpus = os.cpus();
  return { ...counters(linux ? await read('/proc/stat') : '',cpus), cores:cpus.length, at:performance.now() };
}
async function sample(previous) {
  const start = !previous || performance.now() - previous.at > 15000 ? await cpuSample() : previous;
  const [end,mem,home,devices,amd,temperature,stalls,mac] = await Promise.all([
    start === previous ? cpuSample() : delay(300).then(cpuSample),
    linux ? read('/proc/meminfo') : '', disk(os.homedir()),
    nvidia().then(rows=>!rows.length && process.platform === 'win32' ? native.windows() : rows), drm(),
    packageTemperature(),
    Promise.all(['cpu','memory','io'].map(async key=>linux ? pressure(await read('/proc/pressure/'+key)) : null)),
    process.platform === 'darwin' ? native.mac(os.totalmem()) : {},
  ]);
  return { end, data:{
    at:Date.now(), platform:process.platform, wsl, cores:end.cores, ...utilization(start,end),
    load:process.platform === 'win32' ? null : rounded(os.loadavg()[0]),
    ...memory(mem), disk:home, gpus:devices.concat(amd), temperature, ...mac,
    pressure:{cpu:stalls[0],memory:stalls[1],io:stalls[2]},
  }};
}

// No background timer. Concurrent viewers share one bounded probe.
function createSampler(probe = sample, now = () => performance.now()) {
  let last, pending, sampledAt;
  return function snapshot() {
    if (pending) return pending;
    if (last && now() - sampledAt < 3000) return Promise.resolve(last.data);
    pending = probe(last?.end).then(result => {
      last = result;
      sampledAt = now();
      return result.data;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
function summary(data) {
  const percent = space => space?.total ? Math.round(100 * space.used / space.total) : null;
  const peak = values => {
    const available = values.filter(Number.isFinite);
    return available.length ? Math.round(Math.max(...available)) : null;
  };
  return {
    cpu:data.cpu === null ? null : Math.round(data.cpu), ram:percent(data.ram),
    gpu:peak(data.gpus.map(g=>g.busy)), vram:peak(data.gpus.map(g=>percent(g.vram))),
    disk:percent(data.disk), wsl:data.wsl,
  };
}

// One local history for all browser tabs. Thread counts never enter summary()
// or the hub protocol. Do not fill gaps when nobody was watching.
function createTimeline() {
  let rows = [];
  function record(sample,running) {
    const {at} = sample;
    const last = rows.at(-1);
    if (last && at < last.at) rows = [];
    if (rows.length && at - last.at < 3000) return;
    const {cpu,ram,gpu,vram,disk} = summary(sample);
    rows.push({at,cpu,ram,gpu,vram,disk,running});
    while (rows.length > 28800 || rows[0].at <= at-86400000) rows.shift();
  }
  function since(after) {
    let i = rows.length;
    while (i && rows[i-1].at > after) i--;
    return rows.slice(i);
  }
  return { record, since };
}

module.exports = { snapshot:createSampler(), summary, createSampler, createTimeline, counters, utilization, memory, nvidiaRows, pressure };
