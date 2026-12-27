'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { counters, utilization, memory, nvidiaRows, pressure, createSampler, summary } = require('../lib/workstation');
const { macMemory, macGpus, windowsGpus } = require('../lib/workstation-native');

test('CPU uses elapsed busy time across cores, excluding I/O waits and duplicate guest counters', () => {
  const before = counters('cpu  100 0 50 300 20 0 0 0 2 0');
  const after = counters('cpu  120 0 60 360 30 0 0 0 5 0\ncpu0 1 2 3');
  assert.deepEqual(utilization(before,after),{cpu:30,ioWait:10});
  assert.equal(utilization(after,before).cpu,null);
  assert.equal(utilization(before,before).cpu,null);
  const fallback = idle => counters('',[{times:{user:idle,sys:0,irq:0,nice:0,idle}}]);
  assert.deepEqual(utilization(fallback(10),fallback(20)),{cpu:50,ioWait:null});
  assert.equal(utilization(before,fallback(999)).cpu,null);
});

test('Linux memory uses available pages, and zero swap or missing counters stay distinct', () => {
  const m = memory('MemTotal: 100 kB\nMemAvailable: 40 kB\nMemFree: 2 kB\nSwapTotal: 0 kB');
  assert.deepEqual(m.ram,{total:102400,used:61440});
  assert.deepEqual(m.swap,{total:0,used:0});
  assert.equal(memory('').swap,null);
  assert.equal(pressure('some avg10=0.31 avg60=1.3\nfull avg10=2.1'),0.31);
  assert.equal(pressure(''),null);
});

test('NVIDIA rows preserve real zeroes, tolerate unsupported readings and omit driver messages', () => {
  const rows = nvidiaRows('warning\n0, 1311, 4096, 32, [N/A]\r\n12, N/A, 512, N/A, 20.1\r\n');
  assert.deepEqual(rows[0],{busy:0,vram:{used:1311*1048576,total:4096*1048576},temperature:32,watts:null});
  assert.deepEqual(rows[1],{busy:12,vram:null,temperature:null,watts:20.1});
  assert.deepEqual(nvidiaRows('bad, , , , '),[]);
  assert.deepEqual(summary({ram:{used:34,total:100},disk:null,cpu:14.9,gpus:rows,wsl:true,local:'private'}),
    {cpu:15,ram:34,disk:null,gpu:12,vram:32,wsl:true});
  assert.equal(summary({cpu:null,gpus:[]}).gpu,null);
});

test('Windows groups engine contributions by adapter without exposing counter names', () => {
  const counter = (pid,device,engine) => '"GPU Engine(pid_'+pid+'_luid_0x0_0x'+device+'_phys_0_eng_'+engine+'_engtype_3D)"';
  const header = ['"PDH"',counter(1,'a',0),counter(2,'a',0),counter(3,'a',1),counter(4,'b',0)].join(',');
  const rows = windowsGpus(header+'\r\n"time","22.5","10,5","18","0"\r\n');
  assert.deepEqual(rows.map(g=>g.busy),[33,0]);
  assert.ok(!JSON.stringify(rows).includes('pid'));
  assert.deepEqual(windowsGpus(header+'\n"timestamp",""'),[]);
  assert.deepEqual(windowsGpus('No counters available'),[]);
});

test('macOS honors the reported page size, estimates reclaimable memory and handles unified GPUs', () => {
  const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 10.\nPages inactive: 20.\nPages speculative: 2.';
  const m = macMemory(vm,'total = 2048.00M  used = 1.50G  free = 512.00M',100*16384);
  assert.deepEqual(m.ram,{total:100*16384,used:68*16384});
  assert.deepEqual(m.swap,{total:2048*1048576,used:1536*1048576});
  assert.deepEqual(macMemory('','',100),{});
  const input = '"PerformanceStatistics" = {"Renderer Utilization %"=85,"Device Utilization %"=12}';
  assert.deepEqual(macGpus(input),[{busy:12,vram:null,temperature:null,watts:null}]);
  assert.deepEqual(macGpus('unsupported'),[]);
});

test('the workstation sampler coalesces simultaneous requests, retries failures and caches briefly', async () => {
  let calls = 0, at = 0;
  const get = createSampler(async prev => {
    calls++;
    if (calls===1) throw Error('offline');
    return {end:calls,data:{prev}};
  },()=>at);
  await assert.rejects(get());
  await Promise.all([get(),get(),get()]);
  at += 2500;
  await get();
  assert.equal(calls,2);
  at += 1000;
  assert.deepEqual(await get(),{prev:2});
});

test('local chart keeps at most a day in memory, skips duplicate reads and omits thread load from sharing', () => {
  const timeline = require('../lib/workstation').createTimeline();
  const value = {at:1000,cpu:42,ram:null,gpus:[],wsl:false};
  timeline.record(value,3);
  timeline.record(value,2);
  assert.equal(timeline.since(0).length,1);
  assert.deepEqual(timeline.since(0)[0],{at:1000,cpu:42,ram:null,gpu:null,vram:null,disk:null,running:3});
  assert.ok(!('running' in summary({...value,running:5})));
  timeline.record({...value,at:6000},5);
  assert.deepEqual(timeline.since(1000).map(row=>row.running),[5]);
  timeline.record({...value,at:86401000},null);
  assert.deepEqual(timeline.since(0).map(row=>row.running),[5,null]);
});

test('the live chart and pace overlay align peaks by timestamp and preserve gaps', async () => {
  const nodes = new Map();
  function select(id) {
    if (!nodes.has(id)) nodes.set(id,{style:{},checked:[],querySelectorAll(selector){
      assert.equal(selector,'input:checked');
      return this.checked.map(value=>({value}));
    },setAttribute(k,v){this[k]=v;},replaceChildren(){}});
    return nodes.get(id);
  }
  const script = require('node:fs').readFileSync(require.resolve('../lib/ui/workstation'),'utf8');
  const document = {querySelector:select,getElementById:id=>select('#'+id),addEventListener(){}};
  const window = {};
  const history = [{at:10000,cpu:45,ram:81,running:2},{at:12000,cpu:67,ram:62,running:1},{at:24000,cpu:9,ram:0,running:0}];
  const data = {at:24000,cores:8,cpu:9,ram:null,disk:null,gpus:[],pressure:{},history};
  const fetch = async () => ({ok:true,json:async()=>data});
  new Function('window','document','$','setInterval','fetch',script)(window,document,select,()=>{},fetch);
  const ui = window.BurnboardWorkstation;
  select('#workstation').open = true;
  select('#wsRange').value = '5';
  select('#wsMetric').checked = ['cpu','ram'];
  await ui.refresh();
  assert.ok(select('#wsReadout').textContent.includes('CPU 9% · Memory 0% · 0 running'));
  assert.equal(select('#wsPlot')['aria-valuenow'],59);
  select('#wsPlot').onkeydown({key:'Home',preventDefault(){}});
  assert.equal(select('#wsPlot')['aria-valuenow'],0);
  const draw = () => ui.overlay(10000,25000,300,100,[50,75,100]);
  assert.deepEqual(draw(),{key:'',svg:''});
  select('#wsOverlay').checked = ['cpu','ram','gpu'];
  const {key,svg} = draw();
  assert.ok(key.includes('CPU') && key.includes('Memory') && key.includes('GPU unavailable'));
  assert.ok(!key.includes('VRAM') && !svg.includes('<text'));
  assert.ok(svg.includes('50 tokens · Peaks · CPU 67% · Memory 81% · GPU —'));
  assert.ok(svg.includes('100 tokens · Peaks · CPU 9% · Memory 0% · GPU —'));
  assert.ok(svg.includes('75 tokens · Peaks · CPU — · Memory — · GPU —'));
  assert.ok(svg.includes('M50.00 33.00h0.01M250.00 91.00h0.01'), 'gaps break the path');
  assert.ok(!svg.includes('NaN'));
  const perRequest = ui.requestOverlay([11000,24000,900000],300,100,['a','b','c']).svg;
  assert.ok(perRequest.includes('a\nPeaks · CPU 45% · Memory 81% · GPU —'), 'later samples are excluded');
  assert.ok(perRequest.includes('b\nPeaks · CPU 67% · Memory 62% · GPU —'), 'covers the time since the previous request');
  assert.ok(perRequest.includes('c\nPeaks · CPU — · Memory — · GPU —'), 'a long idle stretch is not charged to the next request');
  assert.ok(!perRequest.includes('NaN'));
  select('#wsOverlay').checked = ['ram'];
  assert.ok(!draw().svg.includes('ws-cpu'));
  assert.ok(select('#wsPlot svg').innerHTML.includes('ws-cpu'), 'workstation selection is independent');
});
