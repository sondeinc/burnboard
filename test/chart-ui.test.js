'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');

function inlineScripts() {
  const found = [];
  let cursor = 0, scripts = 0;
  while (true) {
    const open = html.indexOf('<script>', cursor);
    if (open < 0) break;
    const start = open + '<script>'.length;
    const end = html.indexOf('</script>', start);
    assert.ok(end > start, 'inline dashboard script closes');
    found.push(html.slice(start, end));
    scripts++;
    cursor = end + '</script>'.length;
  }
  assert.equal(scripts, 2);
  return found;
}

test('dashboard chart script parses', () => {
  for (const script of inlineScripts()) assert.doesNotThrow(() => new Function(script));
});

test('saved theme is applied before first paint', () => {
  const document = { documentElement: { dataset: {} } };
  const localStorage = { getItem: key => key === 'burnboard.theme' ? 'everforest-light' : null };
  new Function('localStorage', 'document', inlineScripts()[0])(localStorage, document);
  assert.equal(document.documentElement.dataset.theme, 'everforest-light');
});

test('removed Tokyo Night preference migrates to Burnboard', () => {
  let saved = 'tokyo-night';
  const document = { documentElement: { dataset: {} } };
  const localStorage = {
    getItem: () => saved,
    setItem: (_, value) => { saved = value; },
  };
  new Function('localStorage', 'document', inlineScripts()[0])(localStorage, document);
  assert.equal(saved, 'burnboard');
  assert.equal(document.documentElement.dataset.theme, 'burnboard');
});

test('the plot fills its container without stretching the Antigravity icon inside the usage tooltip', () => {
  const css = fs.readFileSync(path.resolve(__dirname,'../lib/ui/usage.css'),'utf8');
  assert.ok(css.includes('.usage-plot > svg'));
  assert.ok(!css.includes('.usage-plot svg'));
  assert.ok(css.includes('.usage-tip .mlogo'));
});

test('Activity exposes a fixed-time pace lens with an 8-hour default', () => {
  assert.ok(html.includes('id="runChartMode"'));
  assert.ok(html.includes('data-mode="pace" class="on"'));
  assert.ok(html.includes('<option value="8" selected>8h</option>'));
  assert.ok(html.includes("let runChartMode = 'pace';"));
  assert.ok(html.includes('function paceChart('));
  assert.ok(html.includes('const end = activityChartNow, start = end - hours * 3600000;'));
});

test('Pace puts the tally and selected resources outside the plot even on nested cards', () => {
  const script = inlineScripts()[1];
  const source = script.slice(script.indexOf('const TOK_PARTS ='), script.indexOf('function kfmt(v)'));
  const now = Date.now();
  const ui = {};
  const draw = new Function('window','activityChartNow','fmt','kfmt',source+';return paceChart;')(
    ui,now,String,String);
  const chart = () => draw([{t:new Date(now).toISOString(),last:123}],92,true,null,8);
  assert.ok(!chart().includes('pace-percent'));
  ui.BurnboardWorkstation = {overlay:()=>({key:'CPU and GPU',svg:'<g class="ws-overlay"/>'})};
  const output = chart();
  const before = output.slice(0,output.indexOf('<svg'));
  assert.ok(before.includes('<b>123</b> tokens in 8h'));
  assert.ok(before.includes('CPU and GPU'));
  const plot = output.slice(output.indexOf('<svg'),output.indexOf('</svg>'));
  assert.ok(plot.includes('ws-overlay') && !plot.includes('<text'));
  assert.ok(output.includes('pace-percent') && output.includes('100%'));
});

test('Requests keeps labels outside the plot, overlays resources and maps clicks to request slots', () => {
  const script = inlineScripts()[1];
  const source = script.slice(script.indexOf('const TOK_PARTS ='), script.indexOf('function kfmt(v)'));
  const ui = {}, scale = [];
  const draw = new Function('window','activityChartNow','fmt','kfmt','hhmmss',source+';return consumptionChart;')(
    ui,0,String,v=>(scale.push(v),String(v)),String);
  const series = [
    {t:'2026-01-01T10:00:00Z',cum:100,cr:80,i:15,o:5},
    {t:'2026-01-01T16:00:00Z',cum:1000,cr:850,i:40,o:10,reset:true},
  ];
  assert.ok(!draw(series,92,true).includes('pace-percent'));
  assert.equal(Math.min(...scale),0,'the token scale never goes negative');
  ui.BurnboardWorkstation = {requestOverlay:(times,w,h,labels)=>{
    assert.deepEqual(times,series.map(p=>Date.parse(p.t)));
    assert.ok(labels[1].includes('cache read: 850') && labels[1].includes('Context compacted'));
    return {key:'CPU and GPU',svg:'<g class="ws-overlay"/>'};
  }};
  const output = draw(series,92,true);
  const before = output.slice(0,output.indexOf('<svg'));
  for (const label of ['<b>1000</b> billed tokens','Cache read','Input','Output','Compacted','2 requests','CPU and GPU'])
    assert.ok(before.includes(label),label);
  assert.ok(!before.includes('Cache write'),'only the token types in use are listed');
  const plot = output.slice(output.indexOf('<svg'),output.indexOf('</svg>'));
  assert.ok(plot.includes('ws-overlay') && !plot.includes('<text'));
  assert.ok(output.includes('pace-percent'));

  const at = script.slice(script.indexOf('function chartTimeAt('),script.indexOf('function jumpToEvent('));
  const timeAt = new Function(at+';return chartTimeAt;')();
  const svg = {dataset:{times:'10,20,30'}};
  assert.deepEqual([0,.3,.34,.66,.7,1].map(f=>timeAt(svg,f)),[10,10,20,20,30,30]);
});

test('History overlays a smoothed trend on the token scale', () => {
  assert.ok(html.includes("lineLabel: 'smoothed trend'"));
  assert.ok(html.includes('lineSharedScale: true, lineSmooth: true'));
  assert.ok(html.includes('function smoothValues('));
  assert.ok(html.includes('function smoothSvgPath('));
});

test('theme picker offers curated dark and light palettes and persists the choice', () => {
  assert.ok(html.includes('id="themeSelect"'));
  assert.ok(html.includes('<span class="theme-label">Theme</span>'));
  for (const theme of ['burnboard', 'catppuccin-mocha', 'rose-pine', 'rose-pine-dawn',
    'everforest-light', 'vitesse-light', 'synthwave-84']) {
    assert.ok(html.includes(`value="${theme}"`), `offers ${theme}`);
  }
  assert.equal((html.match(/tokyo-night/g) || []).length, 1, 'Tokyo Night remains only in migration code');
  assert.ok(html.includes("const THEME_KEY = 'burnboard.theme';"));
  assert.ok(html.includes('localStorage.setItem(THEME_KEY, theme)'));
  assert.ok(html.includes(':root[data-theme="rose-pine-dawn"]'));
  assert.ok(html.includes('color-scheme: light;'));
});

test('plan credits use localized whole numbers rather than currency', () => {
  const usage = fs.readFileSync(path.resolve(__dirname, '..', 'lib/ui/usage.js'), 'utf8');
  assert.ok(usage.includes('${fmt(rl.credits.balance)} credits'));
  assert.ok(!usage.includes('$${esc(rl.credits.balance)} credit'));
  assert.ok(!html.includes('rl.credits.balance'));
});

test('Activity keeps brief quota warnings and links to detailed Usage reports', () => {
  const script = inlineScripts()[1];
  const renderStart = script.indexOf('function render(snap)');
  const renderEnd = script.indexOf('function agentLimits(', renderStart);
  const render = script.slice(renderStart, renderEnd);
  assert.ok(render.includes("$('#hdrstat').textContent"));
  assert.ok(!render.includes('agentLimits(snap)'), 'header does not duplicate the usage limits');
  const tab = html.slice(html.indexOf('<section id="tab-running">'), html.indexOf('<section id="tab-history"'));
  assert.ok(tab.includes('href="#usage?mode=limits"'));
  assert.ok(tab.includes('href="#usage?range=today"'));
  assert.ok(!script.includes('snap.usage'));
  const el = { parentElement:{} };
  const source = script.slice(script.indexOf('function renderQuota('), script.indexOf('const SRC_LABEL'));
  const quota = new Function('$', 'agentLimits', 'srcFilter', 'limitWindowText', source + ';return renderQuota;');
  const agents = [{id:'codex',label:'Codex',mark:'',windows:['32% left']},{id:'claude',label:'Claude Code',mark:'',windows:['8% left']}];
  quota(()=>el, ()=>agents, 'claude', w=>w)({});
  assert.ok(el.innerHTML.includes('8% left'));
  assert.ok(!el.innerHTML.includes('Codex'));
  quota(()=>el, ()=>[], '', w=>w)({});
  assert.equal(el.parentElement.hidden,true);
});

test('remaining quota colors follow the 30% and 10% boundaries in both limit views', () => {
  const script = inlineScripts()[1];
  const start = script.indexOf('function limitWindowText(');
  const end = script.indexOf('function untilReset(', start);
  const render = new Function(`${script.slice(start, end)}; return limitWindowText;`)();
  for (const [used, label, color] of [
    [0, 100, 'green'], [70, 30, 'green'], [70.1, 29, 'yellow'],
    [90, 10, 'yellow'], [90.1, 9, 'red'], [99.5, 0.5, 'red'],
  ]) {
    assert.equal(render({ used_percent: used, window_minutes: 300 }),
      `<b style="color:var(--${color})">${label}% left</b> of 5-hour`);
  }
  assert.equal(render({ status: 'rejected', window_minutes: 300 }), '<b>limit reached</b> 5-hour');
});

test('live Activity marks every rebuilt scrolling pane with a stable session key', () => {
  for (const suffix of [':prompt:first', ':prompt:latest', ':commands', ':turns']) {
    assert.ok(html.includes(`t.id + '${suffix}'`), `keys ${suffix}`);
  }
  assert.equal((html.match(/data-scroll-flow="append"/g) || []).length, 2);
  assert.equal((html.match(/data-scroll-flow="prepend"/g) || []).length, 2);
  assert.ok(html.includes("captureScrollState($('#activeThreads'), $('#live'))"));
  assert.ok(html.includes("restoreScrollState(scrollState, $('#activeThreads'), $('#live'))"));
});

test('live Activity scroll restoration follows append and prepend content', () => {
  const script = inlineScripts()[1];
  const start = script.indexOf('function captureScrollState(');
  const end = script.indexOf('function renderLiveTree(', start);
  assert.ok(start >= 0 && end > start, 'scroll helpers are present');
  const helpers = new Function(`${script.slice(start, end)}; return { captureScrollState, restoreScrollState };`)();
  const root = el => ({ querySelectorAll: () => [el] });
  const pane = (key, flow, top, height = 1000) => ({
    dataset: { scrollKey: key, scrollFlow: flow },
    scrollTop: top, scrollLeft: 7,
    scrollHeight: height, clientHeight: 200,
    scrollWidth: 500, clientWidth: 300,
  });

  const readingAppend = pane('message', 'append', 260);
  const appendState = helpers.captureScrollState(root(readingAppend));
  const longerAppend = pane('message', 'append', 0, 1120);
  helpers.restoreScrollState(appendState, root(longerAppend));
  assert.equal(longerAppend.scrollTop, 260, 'append content keeps an intentional reading offset');
  assert.equal(longerAppend.scrollLeft, 7, 'horizontal position is retained too');

  const bottomAppend = pane('message', 'append', 800);
  const bottomState = helpers.captureScrollState(root(bottomAppend));
  const grownAppend = pane('message', 'append', 0, 1120);
  helpers.restoreScrollState(bottomState, root(grownAppend));
  assert.equal(grownAppend.scrollTop, 920, 'append content remains bottom-pinned');

  const readingLatestFirst = pane('commands', 'prepend', 260);
  const prependState = helpers.captureScrollState(root(readingLatestFirst));
  const longerLatestFirst = pane('commands', 'prepend', 0, 1120);
  helpers.restoreScrollState(prependState, root(longerLatestFirst));
  assert.equal(longerLatestFirst.scrollTop, 380, 'prepended rows do not displace the visible old rows');

  const topLatestFirst = pane('commands', 'prepend', 0);
  const topState = helpers.captureScrollState(root(topLatestFirst));
  const grownLatestFirst = pane('commands', 'prepend', 300, 1120);
  helpers.restoreScrollState(topState, root(grownLatestFirst));
  assert.equal(grownLatestFirst.scrollTop, 0, 'latest-first panes remain pinned to newest rows at the top');
});

test('Activity identifies the session worktree beside repository and branch', () => {
  const script = inlineScripts()[1];
  const start = script.indexOf('function worktreeLabel(');
  const end = script.indexOf('function focusBlock(', start);
  assert.ok(start >= 0 && end > start, 'worktree label helper is present');
  const worktreeLabel = new Function(`${script.slice(start, end)}; return worktreeLabel;`)();

  assert.equal(worktreeLabel('/home/kenpo/Repos/sonde/.worktrees/codex/memory-allocator'),
    'codex/memory-allocator');
  assert.equal(worktreeLabel('/home/kenpo/Repos/sonde/.codex/worktrees/issue-1234'), 'issue-1234');
  assert.equal(worktreeLabel('/home/kenpo/Repos/sonde/'), 'sonde');
  assert.equal(worktreeLabel(null), '');
  assert.ok(html.includes('worktree: ${esc(short(worktree, 56))}'));
  assert.ok(html.includes('title="${attr(t.cwd)}"'));
});

test('Activity has an Active threads header styled like the Attention brief', () => {
  const tab = html.slice(html.indexOf('<section id="tab-running">'), html.indexOf('<section id="tab-history"'));
  const header = tab.slice(tab.indexOf('<div class="fr-heading run-heading">'), tab.indexOf('<div id="activeThreads">'));
  for (const part of ['<h2>Active threads</h2>', 'id="runCount"', 'id="runChartMode"', 'id="runSort"'])
    assert.ok(header.includes(part), part);
  assert.ok(!tab.includes('id="running"'), 'the route must not scroll past the attention brief');
  assert.ok(tab.indexOf('Active threads') < tab.indexOf('<div id="activeThreads">'), 'header sits above the running list');
  assert.match(html, /\$\('#runCount'\)\.textContent = liveCount/);
  assert.match(html, /thread\$\{liveCount === 1 \? '' : 's'\} running now\./);
});

test('Release Two entry points and Live Monitor remain local and opt-in', () => {
  assert.ok(html.includes('id="attention"'));
  assert.ok(html.includes('data-tab="worktrees"'));
  assert.ok(html.includes('id="worktrees"'));
  assert.ok(html.includes('<script src="/flight-recorder.js"></script>'));
  assert.ok(html.includes("BurnboardFlightRecorder.mount($('#attention'), $('#worktrees'))"));
  const investigation = fs.readFileSync(path.resolve(__dirname, '..', 'lib', 'ui', 'investigate.js'), 'utf8');
  assert.match(investigation, /monitor: false/);
  assert.match(investigation, /Turn on Live Monitor/);
  assert.doesNotMatch(investigation, /Agentic monitor/i);
  const flight = fs.readFileSync(path.resolve(__dirname, '..', 'lib', 'ui', 'flight-recorder.js'), 'utf8');
  for (const control of ['Acknowledge', 'Snooze 1h', 'Dismiss', 'Rule controls']) assert.ok(flight.includes(control));
  assert.match(investigation, /Human outcome/);
});

test('team comparisons leave Live activity reachable and provide a way back to Usage', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'lib/ui/compare.js'), 'utf8');
  const elements = { '#activityCompare':{hidden:false,dataset:{defaultUrl:'#usage?scope=team'}} };
  const get = id => elements[id] ||= {};
  const live = get('#tabs [data-tab="running"]');
  live.href = '#running';
  const comparison = new Function('window','$','curTab','location',source + ';return window.BurnboardCompare;')(
    {},get,'usage',{hash:'#usage?compare=station:a'});
  comparison.navigation(['station:a','station:b'],'team','cost','week');
  assert.equal(live.href, '#running');
  assert.equal(comparison.active('running'), false);
  assert.equal(comparison.active('usage'), true);
  assert.equal(get('#activityCompare').href,get('#tabs [data-tab="usage"]').href);
  assert.ok(get('#activityCompare').href.startsWith('#usage?'));
  comparison.navigation();
  assert.equal(get('#activityCompare').href, '#usage?scope=team');
});

test('stacked model shades stay distinct within families and stable across filters', () => {
  const { modelPalette: groups } = modelHelpers();
  const names = ['gpt-5.4','claude-opus-5','gemini-4-carbon','unknown','claude-sonnet-5','codex-auto-review','gemini-4-neon'];
  const tiers = [
    ['claude-fable-5-2','claude-opus-5-6','claude-sonnet-5-6','claude-haiku-5-5'],
    ['gpt-6.3-astra','gpt-6.2-sol','gpt-6.1-terra','gpt-6-luna'],
    ['gemini-4-carbon','gemini-4-neon','gemini-helium','gemini-4-hydrogen'],
  ];
  for (const family of tiers) {
    const [{ members, shades }] = groups([...family].reverse());
    assert.deepEqual(members, family);
    const levels = members.map(name => parseFloat(shades.get(name).split(' ')[2]));
    assert.ok(levels.every((value,i) => !i || levels[i-1] < value));
  }
  const all = groups(names);
  assert.deepEqual(all.map(g => g.label), ['Claude','Codex','Antigravity','Other']);
  assert.equal(new Set(all.flatMap(g => [...g.shades.values()])).size, names.length);
  for (const { members, shades } of all) {
    const hues = members.map(name => shades.get(name).split(' ')[0]);
    assert.equal(new Set(hues).size, 1);
    const name = members.at(-1);
    const original = shades.get(name);
    const [filtered] = groups([name]);
    assert.deepEqual(filtered.members, [name]);
    assert.equal(filtered.shades.get(name), original);
  }
});

function modelHelpers() {
  const script = inlineScripts()[1];
  const source = script.slice(script.indexOf('const OPENAI_MARK ='), script.indexOf('function matchesModelFacet('));
  return new Function(source + ';return { modelPalette, modelStyle };')();
}

test('Live Activity uses the chart shade for each family and a readable label in both themes', () => {
  const { modelPalette, modelStyle } = modelHelpers();
  for (const [model, source] of [['claude-opus-5-6','claude'], ['gpt-6.3-astra','codex'],
    ['gemini-4-carbon','antigravity'], ['codex-auto-review','codex']]) {
    const style = modelStyle(model, source);
    assert.equal(style.shade, modelPalette([model])[0].shades.get(model));
    assert.equal(style.color, modelStyle('', source).color);
    assert.ok(style.color.startsWith('light-dark('));
    assert.ok(style.mark);
  }
  assert.equal(modelStyle('claude-opus-5-6','antigravity').shade, modelStyle('claude-opus-5-6').shade);
  assert.equal(modelStyle('unknown','antigravity').color, modelStyle('gemini-4-neon').color);
});

test('model legends include only positive activity for the plotted lines, interval range and measure', () => {
  const usage = fs.readFileSync(path.resolve(__dirname, '../lib/ui/usage.js'), 'utf8');
  const source = usage.slice(usage.indexOf('function activeModels('), usage.indexOf('function plot('));
  const active = new Function(source + ';return activeModels;')();
  const a = { key:'station:a' }, b = { key:'station:b' };
  const series = [{ lines:{} }, { lines:{
    [a.key]: { models:{ opus:{tokens:1, usd:0}, idle:{tokens:0, usd:0} } },
    [b.key]: { models:{ carbon:{tokens:10, usd:0.001} } },
  } }];
  assert.deepEqual(active(series, [a], m => m.tokens), ['opus']);
  assert.deepEqual(active(series, [b], m => m.tokens), ['carbon']);
  assert.deepEqual(active(series, [a,b], m => m.tokens), ['carbon','opus']);
  assert.deepEqual(active(series, [a,b], m => m.usd), ['carbon']);
  assert.deepEqual(active(series, [a], m => m.usd), []);
  assert.deepEqual(active(series.slice(0,1), [a,b], m => m.tokens), []);
});

test('ordinary provider legends follow the active measure and ignore empty intervals', () => {
  const usage = fs.readFileSync(path.resolve(__dirname, '../lib/ui/usage.js'), 'utf8');
  const source = usage.slice(usage.indexOf('function activeModels('), usage.indexOf('function plot('));
  const active = new Function(source + ';return activeModels;')();
  const group = [{key:'claude'}];
  const series = [{ values:{} }, { values:{
    claude:{ models:{ opus:{tokens:22,usd:.01}, unknown:{tokens:5,usd:0} } },
    codex:{ models:{ astra:{tokens:20,usd:.02} } },
  } }];
  assert.deepEqual(active(series,group,m=>m.tokens), ['opus','unknown']);
  assert.deepEqual(active(series,group,m=>m.usd), ['opus']);
});

test('bucket stacks preserve totals, share the call denominator and keep gaps empty', () => {
  const script = inlineScripts()[1];
  const source = script.slice(script.indexOf('function modelBands('), script.indexOf('function tspark('));
  const bands = new Function('modelPalette', source + ';return modelBands;')(modelHelpers().modelPalette);
  const cells = { day:{calls:4, models:{
    'claude-opus-5-6':{outTokens:30,calls:1}, 'claude-sonnet-5-6':{outTokens:10,calls:3},
  } } };
  const avg = bands(['day','gap'],cells,'avgOut',[10,0]);
  const amounts = (name, color, value) => name + '=' + value + ' ';
  assert.equal(avg.render(0, amounts), 'claude-opus-5-6=7.5 claude-sonnet-5-6=2.5 ');
  assert.equal(avg.render(1, amounts), '');
  assert.ok(bands(['day'],cells,'outTokens',[42]).render(0, amounts).includes('unknown=2 '));
  assert.equal(bands(['day'],cells,'outTokens',[0]),null);
  assert.equal(bands(['day'],false,'outTokens',[40]),null);
});

test('Pace stacks models within an interval and Requests keeps the token type breakdown on hover', () => {
  const script = inlineScripts()[1];
  const charts = script.slice(script.indexOf('const TOK_PARTS ='), script.indexOf('function kfmt(v)'));
  const bands = script.slice(script.indexOf('function modelBands('), script.indexOf('function tspark('));
  const now = Date.now();
  const draw = new Function('window','activityChartNow','fmt','kfmt','hhmmss','modelPalette','esc',
    charts + bands + ';return { paceChart, consumptionChart };')({},now,String,String,String,modelHelpers().modelPalette,String);
  const series = [
    {t:new Date(now).toISOString(),model:'claude-opus-5-6',i:30,cr:70,cum:100},
    {t:new Date(now).toISOString(),model:'claude-sonnet-5-6',i:50,cum:150},
  ];
  const { parse } = require('./fake-dom').createDocument();
  const pace = parse(draw.paceChart(series,140,true,null,8,true));
  assert.equal(pace.querySelectorAll('.pace-part').length,2);
  const bars = pace.querySelectorAll('rect');
  assert.equal(bars.length,2);
  assert.notEqual(bars[0].getAttribute('fill'),bars[1].getAttribute('fill'));
  assert.ok(pace.textContent.includes('150 tokens in 5m'));
  const requests = parse(draw.consumptionChart(series,140,true,null,true));
  assert.deepEqual(requests.querySelectorAll('rect').map(el=>el.getAttribute('fill')),bars.map(el=>el.getAttribute('fill')));
  assert.ok(requests.textContent.includes('cache read: 70'));
});
