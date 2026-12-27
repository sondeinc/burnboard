'use strict';

window.BurnboardWorkstation = (() => {
  const metrics = {cpu:'CPU',ram:'Memory',gpu:'GPU',vram:'VRAM',disk:'Home disk'};
  const history = [];
  let busy = false, paused = false;
  const valid = n => Number.isFinite(n) && n >= 0 && n <= 100;
  const pct = n => valid(n) ? Math.round(n) + '%' : '—';
  const size = bytes => bytes >= 1024**3 ? (bytes/1024**3).toFixed(1)+' GiB' : Math.round(bytes/1024**2)+' MiB';
  const ratio = space => space?.total ? 100*space.used/space.total : null;
  const amount = space => space?.total ? size(space.used)+' / '+size(space.total) : 'Unavailable';
  const peak = values => values.some(valid) ? Math.max(...values.filter(valid)) : null;

  function meters(values) {
    return Object.entries(metrics).map(([key,label]) => {
      const value = values[key];
      const bar = valid(value) ? '<i style="width:'+Math.round(value)+'%"></i>' : '';
      return '<span class="ws-metric ws-'+key+'"><span>'+label+'</span><b>'+pct(value)+'</b>'+
        '<span class="ws-track" aria-hidden="true">'+bar+'</span></span>';
    }).join('');
  }
  function shared(sample,now) {
    if (!sample || !Number.isFinite(sample.at) || !Number.isFinite(now) || now-sample.at >= 120000) return '';
    const time = new Date(sample.at).toLocaleTimeString();
    const remaining = Math.min(120000,120000-(now-sample.at));
    return '<div class="ws-shared" data-ttl="'+remaining+'"><small>Utilization'+(sample.wsl ? ' · WSL' : '')+' · Received '+time+
      '</small><div>'+meters(sample)+'</div></div>';
  }
  // Real timestamps let the same measurements line up with every fixed-clock
  // thread chart. The request-index view has no such time axis.
  let cached, view, cursor = null;
  const time = new Intl.DateTimeFormat([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format;
  function buckets(start,end,count,key) {
    if (cached && cached.start===start && cached.end===end && cached.count===count && cached.key===key)
      return cached.rows;
    const rows = Array.from({length:count},()=>({running:null,usage:null}));
    for (let i=history.length-1;i>=0;i--) {
      const sample = history[i];
      if (sample.at < start) break;
      if (sample.at > end) continue;
      const index = Math.min(count-1,Math.floor((sample.at-start)*count/(end-start)));
      const row = rows[index];
      if (valid(sample[key])) row.usage = Math.max(row.usage ?? 0,sample[key]);
      if (Number.isInteger(sample.running)) row.running = Math.max(row.running ?? 0,sample.running);
    }
    cached = {start,end,count,key,rows};
    return rows;
  }
  function line(rows,x,y) {
    let path = '', drawing = false;
    for (const [i,row] of rows.entries()) {
      if (!valid(row.usage)) { drawing = false; continue; }
      // A round cap on a tiny segment keeps isolated readings visible.
      path += (drawing ? 'L' : 'M') + x(i).toFixed(2)+' '+y(row.usage).toFixed(2)+(drawing?'':'h0.01');
      drawing = true;
    }
    return '<path class="ws-trace" d="'+path+'"/>';
  }
  function overlay(start,end,count,left,top,width,height,tokens) {
    const key = $('#wsOverlay').value;
    if (!key) return '';
    const rows = buckets(start,end,count,key);
    const step = width/count;
    const trace = line(rows,i=>left+(i+.5)*step,v=>top+height*(1-v/100));
    const targets = rows.map((row,i)=>row.usage === null ? '' : '<rect x="'+(left+i*step).toFixed(2)+'" y="'+top+'" width="'+step+
      '" height="'+height+'" fill="transparent"><title>'+time(start+i*(end-start)/count)+' · '+tokens[i].toLocaleString()+
      ' tokens · Workstation '+metrics[key]+' peak '+pct(row.usage)+'</title></rect>').join('');
    const legend = targets ? 'Peak '+metrics[key]+' · 0–100%' : metrics[key]+' unavailable';
    return '<g class="ws-overlay">'+trace+'<text x="'+(left+width-3)+'" y="'+(top+11)+
      '" text-anchor="end">'+legend+'</text>'+targets+'</g>';
  }
  function inspect(index) {
    if (!view) return;
    const {rows,start,step,key} = view;
    cursor = index === null ? null : Math.max(0,Math.min(rows.length-1,index));
    const i = cursor ?? rows.length-1, row = rows[i];
    const text = time(start+i*step)+' – '+time(start+(i+1)*step)+' · '+metrics[key]+' '+pct(row.usage)+
      ' · '+(row.running === null ? '—' : row.running)+' running';
    const mark = $('#wsPlot i');
    mark.hidden = cursor === null;
    mark.style.left = ((i+.5)*100/rows.length)+'%';
    $('#wsReadout').textContent = text;
    $('#wsPlot').setAttribute('aria-valuenow',i);
    $('#wsPlot').setAttribute('aria-valuetext',text);
  }
  function plot() {
    if (!history.length || !$('#workstation').open) return;
    const key = $('#wsMetric').value;
    const end = history.at(-1).at, duration = Number($('#wsRange').value)*60000, start = end-duration;
    const count = Math.min(240,duration/5000), step = duration/count;
    const rows = buckets(start,end,count,key);
    view = {start,rows,step,key};
    const max = Math.max(1,...rows.map(r=>r.running || 0));
    const w = 1000/count;
    const bars = rows.map((r,i)=>{
      if (r.running === null) return '';
      const h = Math.max(1,r.running*120/max);
      return '<rect x="'+((i+.1)*w)+'" y="'+(120-h)+'" width="'+(.8*w)+'" height="'+h+'"/>';
    }).join('');
    $('#wsPlot svg').innerHTML = bars+line(rows,i=>(i+.5)*w,v=>119-1.18*v);
    $('#wsEmpty').textContent = rows.every(row=>row.usage===null) ? 'No '+metrics[key]+' samples in this range'
      : rows.filter(row=>row.usage!==null).length < 2 ? 'Collecting utilization history…' : '';
    $('#wsPlot').setAttribute('aria-valuemax',count-1);
    $('#wsThreadScale').innerHTML = max+'<br><br>0';
    $('#wsTicks').innerHTML = [0,.25,.5,.75,1].map(f=>'<span>'+time(start+duration*f)+'</span>').join('');
    inspect(cursor);
  }
  const chart = document.querySelector('#wsPlot');
  chart.onpointermove = chart.onpointerdown = event => {
    if (!view) return;
    const rect = chart.getBoundingClientRect();
    inspect(Math.floor((event.clientX-rect.left)/rect.width*view.rows.length));
  };
  chart.onpointerleave = chart.onblur = () => inspect(null);
  chart.onkeydown = event => {
    if (!view) return;
    const last = view.rows.length-1, i = cursor ?? last;
    const choices = {ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:last,Escape:null};
    if (Object.hasOwn(choices,event.key)) {
      event.preventDefault();
      inspect(choices[event.key]);
    }
  };
  for (const id of ['wsMetric','wsRange'])
    document.getElementById(id).onchange = () => { cursor = null; plot(); };
  document.getElementById('workstation').ontoggle = plot;
  function render(s) {
    for (const row of s.history) {
      if (!history.length || row.at > history.at(-1).at) history.push(row);
    }
    while (history.length && history[0].at <= s.at-86400000) history.shift();
    cached = null;
    plot();
    const values = {
      cpu:s.cpu, ram:ratio(s.ram), disk:ratio(s.disk),
      gpu:peak(s.gpus.map(g=>g.busy)), vram:peak(s.gpus.map(g=>ratio(g.vram))),
    };
    $('#wsScope').textContent = s.wsl ? 'WSL · Host GPU' :
      ({darwin:'macOS',linux:'Linux',win32:'Windows'})[s.platform] || 'This computer';
    $('#wsReadings').innerHTML = meters(values);
    const tile = (key,title,main,detail) => '<div class="ws-'+key+'"><strong>'+title+'</strong><b>'+main+
      '</b><small>'+detail+'</small></div>';
    const gpu = s.gpus.map((g,i) => [
      s.gpus.length > 1 && 'GPU '+(i+1), pct(g.busy), g.vram && amount(g.vram)+' VRAM',
      g.temperature !== null && g.temperature+' °C', g.watts !== null && Math.round(g.watts)+' W',
    ].filter(Boolean).join(' · ')).join('<br>');
    const cpu = [s.cores+' logical CPUs',s.load !== null && '1 min load '+s.load,
      s.temperature !== null && s.temperature+' °C',s.ioWait !== null && 'I/O wait '+s.ioWait+'%'].filter(Boolean);
    const memory = s.ram ? size(s.ram.total-s.ram.used)+(s.available?' available':' free') : '';
    const swap = s.swap ? (s.swap.total ? amount(s.swap)+' swap' : 'Swap off') : '';
    const disk = s.disk ? size(s.disk.free)+' available to this user' : 'No filesystem reading';
    const pressure = [['cpu','CPU'],['memory','memory'],['io','I/O']].filter(([k])=>valid(s.pressure[k]))
      .map(([k,label])=>label+' '+s.pressure[k]+'%').join(' · ');
    $('#wsDetails').innerHTML =
      tile('cpu','CPU busy',pct(s.cpu),cpu.join(' · ')) +
      tile('ram',s.estimated ? 'Memory used (est.)' : 'Memory used',amount(s.ram),[memory,swap].filter(Boolean).join(' · ')) +
      tile('gpu',s.wsl?'Host GPU':'GPU',gpu || 'Unavailable',s.gpus.length > 1
        ? 'Meters show the highest use across GPUs.' : gpu ? 'Graphics and compute activity' : 'No supported driver counters detected.') +
      tile('disk','Home disk used',amount(s.disk),disk) +
      (pressure ? '<p><b>Resource pressure</b> · '+pressure+'<br>Share of the last 10 seconds when at least one task waited for each resource.</p>' : '') +
      (s.wsl ? '<p>CPU, memory and disk cover the WSL environment. GPU readings include Windows activity.</p>' : '') +
      (s.estimated ? '<p>On macOS, available memory includes free, inactive and speculative pages. Unified memory has no separate VRAM meter.</p>' : '');
    $('#wsTime').textContent = 'Updated '+new Date(s.at).toLocaleTimeString()+' · Every 5 s · Up to 24h in local memory';
  }
  async function refresh() {
    if (busy || paused || document.hidden || $('#tab-running').hidden) return;
    busy = true;
    try {
      const res = await fetch('/api/workstation?after='+(history.at(-1)?.at || 0),{signal:AbortSignal.timeout(7000)});
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!paused) render(data);
    } catch {
      if (paused) return;
      $('#wsReadings').textContent = 'Readings unavailable';
      $('#wsDetails').replaceChildren();
      $('#wsTime').textContent = 'Retrying in 5 seconds';
    } finally { busy = false; }
  }
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,5000);
  return { refresh, shared, overlay, pause(value) {
    paused = value;
    if (paused) $('#wsTime').textContent = 'Updates paused';
    else refresh();
  }};
})();
