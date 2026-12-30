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
  const resources = Object.keys(metrics);
  for (const id of ['wsOverlay','wsMetric']) {
    const group = document.getElementById(id);
    group.innerHTML = '<span>'+(id==='wsOverlay' ? 'Workstation overlays' : 'Resources')+'</span>'+
      resources.map(key => '<label class="ws-'+key+'"><input type="checkbox" value="'+key+'"'+
        (id==='wsMetric' && key==='cpu' ? ' checked' : '')+'>'+metrics[key]+'</label>').join('');
  }
  function selected(group) {
    return Array.from($(group).querySelectorAll('input:checked'),input=>input.value);
  }
  // All thread cards share the same clock. Bucket the workstation samples
  // once per window, even when every resource is selected.
  let cached, view, cursor = null;
  const time = new Intl.DateTimeFormat([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format;
  function buckets(start,end,count) {
    if (cached && cached.start===start && cached.end===end && cached.count===count)
      return cached.rows;
    const rows = Array.from({length:count},()=>({running:null}));
    for (let i=history.length-1;i>=0;i--) {
      const sample = history[i];
      if (sample.at < start) break;
      if (sample.at > end) continue;
      const index = Math.min(count-1,Math.floor((sample.at-start)*count/(end-start)));
      const row = rows[index];
      for (const key of resources) {
        if (valid(sample[key])) row[key] = Math.max(row[key] ?? 0,sample[key]);
      }
      if (Number.isInteger(sample.running)) row.running = Math.max(row.running ?? 0,sample.running);
    }
    cached = {start,end,count,rows};
    return rows;
  }
  function line(rows,key,x,y) {
    let path = '', drawing = false;
    for (const [i,row] of rows.entries()) {
      if (!valid(row[key])) { drawing = false; continue; }
      // A round cap on a tiny segment keeps isolated readings visible.
      path += (drawing ? 'L' : 'M') + x(i).toFixed(2)+' '+y(row[key]).toFixed(2)+(drawing?'':'h0.01');
      drawing = true;
    }
    return '<path class="ws-trace ws-'+key+'" d="'+path+'"/>';
  }
  // A request covers the work since the one before it. Look back far enough to
  // meet a five-second sample, but not across a long idle stretch.
  function requestPeaks(times) {
    return times.map((at,i) => {
      const from = at-Math.max(10000,Math.min(300000,at-(times[i-1] ?? at)));
      let low = 0, high = history.length;
      while (low < high) {
        const middle = (low+high) >> 1;
        if (history[middle].at < from) low = middle+1; else high = middle;
      }
      const row = {};
      for (; low<history.length && history[low].at<=at; low++) {
        for (const key of resources) {
          const value = history[low][key];
          if (valid(value)) row[key] = Math.max(row[key] ?? 0,value);
        }
      }
      return row;
    });
  }
  function traces(keys,rows,width,height,label,note) {
    const step = width/rows.length;
    const lines = keys.map(key => line(rows,key,i=>(i+.5)*step,v=>height*(1-v/100))).join('');
    const legend = keys.map(key => {
      const available = rows.some(row=>valid(row[key]));
      return '<span class="pace-resource ws-'+key+'">'+metrics[key]+(available ? '' : ' unavailable')+'</span>';
    }).join('');
    const targets = rows.map((row,i)=>{
      const peaks = keys.map(key=>metrics[key]+' '+pct(row[key])).join(' · ');
      return '<rect x="'+(i*step).toFixed(2)+'" width="'+step+'" height="'+height+'" fill="transparent"><title>'+
        label(i)+'Peaks · '+peaks+'</title></rect>';
    }).join('');
    return {
      key:'<span class="pace-resources" title="'+note+'"><span>Peak usage</span>'+legend+'</span>',
      svg:'<g class="ws-overlay">'+lines+targets+'</g>',
    };
  }
  function overlay(start,end,width,height,tokens,details) {
    const keys = selected('#wsOverlay');
    if (!keys.length) return {key:'',svg:''};
    const count = tokens.length;
    return traces(keys,buckets(start,end,count),width,height,
      i => time(start+i*(end-start)/count)+' · '+tokens[i].toLocaleString()+' tokens · '+(details?.[i] ? '\n'+details[i]+'\n' : ''),
      'Highest reading in each interval');
  }
  function requestOverlay(times,width,height,labels) {
    const keys = selected('#wsOverlay');
    if (!keys.length) return {key:'',svg:''};
    return traces(keys,requestPeaks(times),width,height,i => labels[i]+'\n',
      'Highest reading since the previous request, looking back 10 seconds to 5 minutes');
  }
  function inspect(index) {
    if (!view) return;
    const {rows,start,step,keys} = view;
    cursor = index === null ? null : Math.max(0,Math.min(rows.length-1,index));
    const i = cursor ?? rows.length-1, row = rows[i];
    const text = [time(start+i*step)+' – '+time(start+(i+1)*step),
      ...keys.map(key => metrics[key]+' '+pct(row[key])),
      (row.running === null ? '—' : row.running)+' running'].join(' · ');
    const mark = $('#wsPlot i');
    mark.hidden = cursor === null;
    mark.style.left = ((i+.5)*100/rows.length)+'%';
    $('#wsReadout').textContent = text;
    $('#wsPlot').setAttribute('aria-valuenow',i);
    $('#wsPlot').setAttribute('aria-valuetext',text);
  }
  function plot() {
    if (!history.length || !$('#workstation').open) return;
    const keys = selected('#wsMetric');
    const end = history.at(-1).at, duration = Number($('#wsRange').value)*60000, start = end-duration;
    const count = Math.min(240,duration/5000), step = duration/count;
    const rows = buckets(start,end,count);
    view = {start,rows,step,keys};
    const max = Math.max(1,...rows.map(r=>r.running || 0));
    const w = 1000/count;
    const bars = rows.map((r,i)=>{
      if (r.running === null) return '';
      const h = Math.max(1,r.running*120/max);
      return '<rect x="'+((i+.1)*w)+'" y="'+(120-h)+'" width="'+(.8*w)+'" height="'+h+'"/>';
    }).join('');
    $('#wsPlot svg').innerHTML = bars+keys.map(key=>line(rows,key,i=>(i+.5)*w,v=>119-1.18*v)).join('');
    const missing = keys.filter(key=>!rows.some(row=>valid(row[key])));
    $('#wsEmpty').textContent = missing.length ? 'No samples for '+missing.map(key=>metrics[key]).join(', ')+' in this range.' : '';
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
  return { refresh, shared, overlay, requestOverlay, pause(value) {
    paused = value;
    if (paused) $('#wsTime').textContent = 'Updates paused';
    else refresh();
  }};
})();
