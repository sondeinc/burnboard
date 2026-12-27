'use strict';

// Mount after the dashboard helpers and provider marks are initialized.
window.BurnboardUsage = { mount() {
  const costNames = { provider: 'Provider', level: 'Agent level', effort: 'Effort', station: 'Workstation', model: 'Model', day: 'Day', repo: 'Repository', session: 'Session', command: 'Command', prompt: 'Opening request' };
  let mode = 'tokens', range = '30d', costGroup = 'model';
  let chartMetric = '', splitLines = false, stackModels = false;
  const measures = { requests:'Requests', i:'Fresh input tokens', cr:'Cache read tokens',
    cc:'Cache write tokens', o:'Output tokens', instructions:'Instruction tokens' };
  let costData = null, costLimit = 100, costLoad = 0, costPoll;
  const scope = $('#pilotScope');
  const shared = () => !!scope.value && mode !== 'limits';
  let pilotEnabled = false, lastScope = '', teams = [], keys = [], page = 'usage';
  const compare = BurnboardCompare.mount(next => {
    if (!next.length && page !== 'usage') { location.hash = page; return; }
    const target = scope.value || 'team';
    history.replaceState(null, '', next.length ? BurnboardCompare.url(page, next, target, mode, range) : address(mode, []));
    open(mode);
  });
  function controls() {
    $('#comparePicker').hidden = !pilotEnabled || mode === 'limits';
    const comparing = keys.length && mode !== 'limits';
    const title = page === 'usage' ? 'Usage & cost' : BurnboardCompare.views[page][0];
    $('#usageTitle').textContent = title + (comparing ? ' · Comparison' : '');
    $('#usagePurpose').textContent = mode === 'limits' ? 'Check local account limits, reset times and plan details.'
      : comparing ? 'Compare teams, workstations and repositories over the selected period.'
      : 'Review token totals and estimated API costs by date, model or repository.';
    $('#usageMode [data-mode="limits"]').hidden = page !== 'usage';
    if (pilotEnabled) compare.render(keys, teams, scope.value, mode, range);
  }
  let hub = false;
  async function refreshStations() {
    const res = await fetch('/api/pilot');
    const info = await res.json();
    if (info.hub || res.ok) $('#teamsTab').hidden = false;
    if (info.hub) {
      hub = true;
      scope.options[1].textContent = 'Shared usage';
    }
    if (!res.ok) throw Error('Team service unavailable');
    if (!info.enabled) return info;
    pilotEnabled = true;
    compare.setup(info);
    const previous = scope.value;
    for (const option of [...scope.options].slice(2)) if (!option.value.startsWith('group:')) option.remove();
    for (const device of info.stations) scope.add(new Option(device.name, device.name));
    scope.value = previous;
    return info;
  }
  const ready = refreshStations().catch(() => {});

  let opening = 0;
  async function refreshTeams(target, serial) {
    if (hub) await refreshStations();
    if (!pilotEnabled) return;
    const res = await fetch('/api/pilot/teams?list=1');
    if (!res.ok) throw Error('Team list unavailable');
    const list = await res.json();
    if (serial !== opening || (new URLSearchParams(location.hash.split('?')[1]).get('scope') || '') !== target) return;
    teams = list;
    for (const option of [...scope.options]) if (option.value.startsWith('group:')) option.remove();
    for (const t of teams) scope.add(new Option('Team · ' + t.name, 'group:' + t.id));
    if (target.startsWith('group:') && ![...scope.options].some(o => o.value === target))
      scope.add(new Option('Unavailable team', target));
  }
  function showScope(next) {
    if (pilotEnabled && next !== undefined) {
      scope.value = [...scope.options].some(o => o.value === next) ? next : '';
    }
    scope.hidden = !pilotEnabled || mode === 'limits';
    $('#scopeLabel').hidden = !scope.hidden;
    $('#usageExplore').hidden = shared();
    $('#manageTeams').hidden = scope.hidden;
    for (const b of $('#costGroup').children) {
      b.hidden = ['station','provider','level','effort'].includes(b.dataset.group) ? !shared() : shared() && ['session','command','prompt'].includes(b.dataset.group);
      if (b.hidden && costGroup === b.dataset.group) costGroup = 'model';
    }
    if (lastScope !== scope.value) {
      $('#usageReport').hidden = true;
      $('#costRepo').value = $('#costModel').value = $('#costEffort').value = $('#costSearch').value = '';
      $('#costSub').checked = !!scope.value;
    }
    lastScope = scope.value;
    activate('costGroup', 'group', costGroup);
    updateSort();
  }
  function address(selectedMode = mode, selectedKeys = keys) {
    if (selectedKeys.length) return BurnboardCompare.url(page, selectedKeys, scope.value, selectedMode, range);
    const params = new URLSearchParams();
    if (range !== '30d') params.set('range', range);
    if (selectedMode !== 'tokens') params.set('mode', selectedMode);
    if (scope.value) params.set('scope', scope.value);
    return '#usage' + (params.size ? '?' + params : '');
  }
  scope.onchange = () => {
    if (!scope.value && page !== 'usage') { location.hash = page; return; }
    history.replaceState(null, '', address(mode, scope.value ? keys : []));
    open(mode);
  };
  function showHealth(info) {
    const stale = info.stations.filter(s => s.stale && s.scanned).length;
    const pending = info.stations.filter(s => !s.scanned).length;
    const warning = [info.paused && 'Sync paused', stale && stale + ' stale', pending && pending + ' pending'].filter(Boolean);
    if (!info.stations.length) warning.push('No workstations');
    sync.hidden = false;
    sync.classList.toggle('warning', !!warning.length);
    sync.querySelector('summary').textContent = warning.join(' · ') || 'Synced';
    $('#syncDetails').innerHTML = info.stations.map(s => {
      const label = s.scanned ? new Date(s.scanned).toLocaleString() : 'Awaiting first sync';
      return `<span class="${s.stale ? 'stale' : ''}"><b>${esc(s.name)}</b> ${s.stale && s.scanned ? 'Stale · ' : ''}${esc(label)}</span>`;
    }).join('') + `<span>${fmt(info.duplicates)} duplicate requests excluded across history</span>`;
  }

  const sync = $('#pilotStatus');
  sync.onkeydown = e => {
    if (e.key === 'Escape') { sync.open = false; sync.querySelector('summary').focus(); }
  };
  document.addEventListener('click', e => { if (!e.composedPath().includes(sync)) sync.open = false; });

  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  const tokens = n => compact.format(Math.round(n));
  const color = id => id === 'claude' ? '#e8875a' : id === 'codex' ? 'var(--fg)' : id === 'antigravity' ? '#5b9cf6' : 'var(--purple)';
  const mark = id => id === 'claude' ? CLAUDE_MARK : id === 'codex' ? OPENAI_MARK : id === 'antigravity' ? ANTIGRAVITY_MARK : '';
  const provider = id => mark(id) + esc(SRC_LABEL[id] || id);
  const metric = r => mode === 'cost' ? r.cost.total : r.tokens;
  const priced = r => (r.calls || r.requests) > r.unpriced;
  const dollars = r => priced(r) ? costUSD(r.cost.total) : r.unpriced ? 'Unpriced' : '–';
  const percent = n => n > 0 && n < .1 ? '&lt;0.1%' : n.toFixed(1) + '%';
  const date = (at, options) => new Date(at).toLocaleString('en-US', { timeZone: costData.timeZone, ...options });
  const day = at => date(at, { month: 'short', day: 'numeric', year: 'numeric' });

  function legend(d) {
    return d.comparisons ? d.comparisons.map(({ key, label, grand },i) => ({
      ...grand, key, name:esc(label), color:BurnboardCompare.color(i),
      kind:BurnboardCompare.kinds[key.split(':')[0]],
    })) : d.providers.map(p => ({ ...p, key:p.label, name:provider(p.label), color:color(p.label) }));
  }
  // Display tiers, not measured benchmark scores. Keep the lightness ranges
  // disjoint so version accents never invert the ordering between tiers.
  function modelPalette(names) {
    const families = [
      ['claude', 'Claude', 24, 94, { fable:34, opus:42, sonnet:58, haiku:77 }],
      ['codex', 'Codex', 212, 22, { astra:37, pro:37, sol:51, terra:66, mini:70, luna:80, nano:83 }],
      ['antigravity', 'Antigravity', 170, 69, { carbon:36, pro:36, neon:50, helium:66, flash:66, hydrogen:80, lite:80 }],
      ['', 'Other', 278, 54, {}],
    ];
    const versions = new Map([
      ['claude-fable-5-2',31], ['claude-fable-5-1',34], ['claude-fable-5',37],
      ['claude-opus-5-6',39], ['claude-opus-5-5',42], ['claude-opus-5',45],
      ['claude-opus-4-8',47], ['claude-opus-4-7',49], ['claude-opus-4-6',51],
      ['claude-sonnet-5-6',55], ['claude-sonnet-5-5',58], ['claude-sonnet-5',61], ['claude-sonnet-4-6',64],
      ['claude-haiku-5-5',74], ['claude-haiku-4-5',81],
      ['gpt-6.3-astra',33], ['gpt-6.2-astra',37], ['gpt-6-astra',41], ['gpt-5.6-astra',44],
      ['gpt-6.2-sol',47], ['gpt-6.1-sol',51], ['gpt-6-sol',54], ['gpt-5.6-sol',57],
      ['gpt-6.1-terra',64], ['gpt-5.6-terra',68], ['gpt-6-luna',78], ['gpt-5.6-luna',82],
      ['gpt-5.5',45], ['gpt-5.4',49], ['gpt-5.2',53], ['gpt-5.1',56], ['gpt-5',62],
      ['gpt-5.4-mini',70], ['gpt-5-mini',73], ['gpt-5.4-nano',84], ['gpt-5-nano',87],
    ]);
    const groups = [];
    for (const [id, label, hue, saturation, tiers] of families) {
      const members = names.filter(name => vendorForModel(name) === id);
      if (!members.length) continue;
      const shades = new Map(), levels = new Map();
      for (const name of members) {
        const parts = name.toLowerCase().split('-');
        // Prefer the most specific suffix (e.g. Flash Lite).
        const tier = parts.findLast(part => Object.hasOwn(tiers, part));
        const lightness = versions.get(name) ?? (tier ? tiers[tier] : 59);
        levels.set(name, lightness);
        shades.set(name, `hsl(${hue} ${saturation}% ${lightness}%)`);
      }
      members.sort((a,b) => levels.get(a) - levels.get(b));
      groups.push({ label, members, shades });
    }
    return groups;
  }

  // Use the same interpolation weights at every boundary. Independently
  // smoothed curves can cross when a model drops to zero between samples.
  function bandPath(points) {
    return points.map(([x,y], i) => {
      if (!i) return 'M' + x + ' ' + y;
      const [px,py] = points[i-1], dx = (x-px)/3;
      return `C${px+dx} ${py} ${x-dx} ${y} ${x} ${y}`;
    }).join('');
  }

  function plot({ series, hourly, comparisons }, lines, split, models) {
    const host = $('#usageCharts');
    const money = !chartMetric && mode === 'cost';
    const amount = v => v?.[chartMetric || (money ? 'usd' : 'tokens')] || 0;
    const format = money ? costUSD : tokens;
    const last = series.length - 1;
    const x = i => last ? i * 100 / last : 50;
    const clock = { hour: 'numeric', minute: '2-digit' };
    const stamp = at => date(at, hourly ? clock : { month: 'short', day: 'numeric' });
    const peak = series.reduce((max, s) => Math.max(max, ...Object.values(s.lines || s.values).map(amount)), 0);
    const scale = 10 ** Math.floor(Math.log10(peak || 1));
    const ceiling = Math.ceil(peak / scale * 2) / 2 * scale || 1;
    const groups = split ? lines.map(line => [line]) : [lines];
    const families = modelPalette(models);
    const colors = new Map();
    for (const { members, shades } of families) {
      for (const name of members) colors.set(name, shades.get(name));
    }
    // Match the legend and tooltip order to the stack, from bottom to top.
    models = [...colors.keys()];
    if (models.length) {
      host.innerHTML = '<div class="model-key"><small>Darker shades indicate higher model tiers</small>' + families.map(({ label, members }) =>
        `<div class="u-key"><strong>${label}</strong>${members.map(name =>
          `<span><i style="background:${colors.get(name)}"></i>${esc(name)}</span>`).join('')}</div>`
      ).join('') + '</div>';
    }
    for (const group of groups) {
      const panel = document.createElement('div');
      const line = group[0];
      const heading = split ? `<div class="plot-name"><i style="background:${line.color}"></i>${line.name}</div>` : '';
      panel.innerHTML = heading + '<div class="usage-plot" role="slider" tabindex="0" aria-valuemin="0"></div>';
      host.append(panel);
      const el = panel.querySelector('.usage-plot');
      el.setAttribute('aria-label', split ? panel.querySelector('.plot-name').textContent + ' over time' : 'Usage over time');
      draw(el, group);
    }
    for (const [i, item] of document.querySelectorAll('.u-line').entries()) {
      const highlight = on => {
        for (const g of host.querySelectorAll('g[data-series]'))
          g.style.opacity = on && g.dataset.series !== String(i) ? '.12' : '';
      };
      item.onpointerenter = item.onfocus = () => highlight(true);
      item.onpointerleave = item.onblur = () => highlight(false);
    }

    function draw(el, group) {
      const paths = group.map(p => {
        if (money && !priced(p)) return '';
        const points = series.map((s, i) => [x(i) * 8, 200 * (1 - amount((s.lines || s.values)[p.key]) / ceiling)]);
        const path = models.length ? bandPath(points) : smoothSvgPath(points, 0, 200);
        let fill = `<path d="${path} L800 200 L0 200 Z" fill="currentColor" opacity=".085"/>`;
        if (models.length) {
          const totals = series.map(() => 0);
          const edge = ys => last ? ys.map((y,i) => [x(i)*8,y]) : [[380,ys[0]],[420,ys[0]]];
          let lower = edge(series.map(() => 200));
          fill = models.map(name => {
            const values = series.map(s => amount(s.lines[p.key]?.models?.[name]));
            if (!values.some(Boolean)) return '';
            const upper = edge(values.map((v,i) => 200 * (1 - (totals[i] += v) / ceiling)));
            const polygon = bandPath(upper) + 'L' + bandPath(lower.reverse()).slice(1) + 'Z';
            lower = upper;
            return `<path d="${polygon}" fill="${colors.get(name)}" opacity="${group.length > 1 ? .32 : .68}"/>`;
          }).join('');
        }
        return `<g data-series="${lines.indexOf(p)}" style="color:${p.color}">
          ${fill}
          <path d="${path}" stroke="currentColor" fill="none" stroke-width="2.2" vector-effect="non-scaling-stroke"/>
          ${last ? '' : `<circle cx="400" cy="${points[0][1]}" r="4" fill="currentColor"/>`}</g>`;
      }).join('');
      el.innerHTML = [0, 1, 2, 3].map(i =>
        `<span class="u-grid" style="top:${i * 100/3}%"><span>${format(ceiling * (3-i)/3)}</span></span>`).join('') +
        `<svg viewBox="0 0 800 200" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>
        <div class="u-dates">${[...new Set([0, Math.round(last/2), last])].map(i => `<span>${stamp(series[i].at)}</span>`).join('')}</div>
        <div class="usage-cursor" hidden></div><div class="usage-tip" hidden></div>`;
      const tip = el.querySelector('.usage-tip'), cursor = el.querySelector('.usage-cursor');
      let index = last;
      function show(i) {
        index = Math.max(0, Math.min(i, last));
        const { at, values } = series[index];
        const title = hourly ? date(at, { month: 'short', day: 'numeric', ...clock }) + ' – ' + stamp(Math.min(at + 3600000, costData.now)) : day(at);
        let total = 0, unpriced = 0, requests = 0;
        function display(value, count, unknown) {
          if (!money || !unknown) return format(value);
          return unknown === count ? 'Unpriced' : format(value) + ' *';
        }
        for (const v of split ? [series[index].lines[group[0].key] || { requests:0, unpriced:0 }] : Object.values(values)) {
          total += amount(v);
          unpriced += v.unpriced;
          requests += v.requests;
        }
        const rows = group.map(p => {
          const v = (series[index].lines || values)[p.key] || { unpriced: 0, requests: 0 };
          const detail = models.filter(name => Object.hasOwn(v.models || {}, name)).map(name => {
            const m = v.models[name];
            return `<div class="model-value"><span><i style="background:${colors.get(name)}"></i>${esc(name)}</span><b>${display(amount(m),m.requests,m.unpriced)}</b></div>`;
          }).join('');
          return `<div><span style="color:${p.color}">${p.kind ? p.kind + ' · ' : ''}${p.name}</span><b>${display(amount(v), v.requests, v.unpriced)}</b></div>` + detail;
        });
        tip.innerHTML = `<span>${title}</span>${rows.join('')}` +
          (split ? '' : `<div>${comparisons ? 'Unique total' : 'Total'}<b>${display(total, requests, unpriced)}</b></div>`) +
          (unpriced && money ? `<small>* ${fmt(unpriced)} unpriced requests</small>` : '');
        cursor.hidden = tip.hidden = false;
        cursor.style.left = x(index) + '%';
        tip.style.left = Math.max(0, Math.min(el.clientWidth - tip.offsetWidth, el.clientWidth * x(index)/100 - tip.offsetWidth/2)) + 'px';
        el.setAttribute('aria-valuenow', index);
        el.setAttribute('aria-valuetext', tip.innerText);
      }
      const hide = () => { tip.hidden = cursor.hidden = true; };
      el.setAttribute('aria-valuemax', last);
      el.setAttribute('aria-valuenow', last);
      const point = e => show(Math.round(last * (e.clientX - el.getBoundingClientRect().left) / el.clientWidth));
      el.onpointermove = el.onpointerdown = point;
      el.onpointerleave = el.onblur = hide;
      el.onfocus = () => show(index);
      el.onkeydown = e => {
        if (e.key === 'Escape') return hide();
        const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last }[e.key];
        if (next != null) { e.preventDefault(); show(next); }
      };
    }
  }

  function composition(g, antigravity) {
    const { i, cr, o } = g.cls;
    // null is a count that Antigravity did not record
    const cc = antigravity ? null : g.cls.cc, thinking = antigravity && !g.reasoning ? null : g.reasoning;
    const missing = g.tokens - i - cr - cc - o;
    const cost = mode === 'cost';
    const values = cost ? costClasses.map(([key, label, c]) => [label, antigravity && key === 'cc' ? null : g.cost[key], key === 'cr' ? 'dim' : c, key === 'cc' ? cc : g.cls[key]]) : [
      ['Fresh input', i, 'accent'], ['Cache read', cr, 'dim'], ['Cache write', cc, 'yellow'],
      ['Thinking', thinking, 'purple'], [thinking == null ? 'Output' : 'Other output', o - thinking, 'green'],
    ];
    if (!cost && missing > 0) values.push(['Unclassified', missing, 'red']);
    const amount = n => n != null && priced(g) ? costUSD(n) : '–';
    const totals = cost ? values.map(([k, v, , count]) => [k, amount(v), count]) : [
      ['Processed tokens', tokens(g.tokens)], ['Cached input', tokens(cr)], ['Fresh input', tokens(i)], ['Output', tokens(o)],
    ];
    totals.push(['Est. cache savings', amount(g.savings)]);
    return `<div class="u-totals">${totals.map(([k, v, count]) =>
        `<div>${k}<strong>${v}</strong>${count == null ? (v === '–' && k === 'Cache writes' && antigravity ? '<small>Not recorded</small>' : '') : `<small>${tokens(count)} tokens</small>`}</div>`).join('')}</div>
      <h3>${cost ? 'Share of cost' : 'Tokens'} by type</h3>
      <div class="u-mix">${values.filter(([,n]) => n > 0).map(([, n, c]) =>
        `<i style="flex:${n / (metric(g) || 1)};background:var(--${c})"></i>`).join('')}</div>
      <div class="u-key">${values.map(([k, n, c, count]) => `<span title="${n == null ? 'Not recorded' : fmt(count ?? n) + ' tokens'}">
        <i style="background:var(--${c})"></i>${k} <b>${n == null ? '–' : cost ? (metric(g) ? percent(100*n/metric(g)) : '–') : tokens(n)}</b></span>`).join('')}</div>`;
  }

  function summary(d) {
    const { grand: g, providers } = d;
    const lines = legend(d);
    const comparing = !!d.comparisons;
    const cost = mode === 'cost';
    const split = comparing && splitLines && lines.length > 1;
    const names = new Set();
    if (comparing) {
      for (const slot of d.series) {
        for (const cell of Object.values(slot.lines)) {
          for (const name of Object.keys(cell.models || {})) names.add(name);
        }
      }
    }
    const modelNames = [...names].sort();
    const members = comparing && lines.every(p => p.key.startsWith('station:'));
    const options = comparing ? `<div class="plot-options">
      ${lines.length > 1 ? `<label><input type="checkbox" id="splitLines" ${split ? 'checked' : ''}> Split by ${members ? 'member' : 'line'}</label>` : ''}
      ${modelNames.length ? `<label><input type="checkbox" id="stackModels" ${stackModels ? 'checked' : ''}> Stack by model</label>` : ''}
    </div>` : '';
    const sessions = providers.reduce((n, p) => n + p.sessions, 0);
    const unit = cost ? 'list cost' : 'tokens';
    const main = r => cost ? dollars(r) : tokens(r.tokens);
    const lineAmount = r => chartMetric === 'instructions' ? r.agents + r.claude : (r.cls[chartMetric] ?? r[chartMetric]);
    const metricTitle = cost ? 'Estimated cost' : 'Processed tokens';
    const selector = comparing ? `<select id="compareMeasure" aria-label="Chart measure">
      <option value="">${metricTitle}</option>${Object.entries(measures).map(([value,text]) =>
        `<option value="${value}" ${chartMetric === value ? 'selected' : ''}>${text}</option>`).join('')}</select>` : metricTitle.toLowerCase();
    const chart = !g.requests ? (!cost && g.snapshots ? 'Only saved estimates are available. Switch to Cost to see them.' : 'No recorded requests in this selection.') : !chartMetric && cost && !priced(g) ? 'No priced requests in this selection.' : '';
    $('#costSummary').innerHTML = `<div class="u-hero">
      <div><small>${metricTitle}${comparing ? ' · combined' : ''} · ${day(d.start)}${day(d.start) === day(d.now) ? '' : ' – ' + day(d.now)}</small>
        <strong class="u-main">${main(g)}</strong>
        <div>${fmt(sessions)} sessions · ${fmt(g.requests)} requests</div>
        ${lines.map(p => `<div class="u-provider${comparing ? ' u-line' : ''}" style="--vendor:${p.color}" ${comparing ? 'tabindex="0"' : ''}>
          <div><i></i>${p.name} <small>${p.kind || (fmt(p.sessions) + ' sessions')}</small><b>${chartMetric ? tokens(lineAmount(p)) : main(p)}</b></div>
          ${chartMetric ? measures[chartMetric] + ' · ' : comparing ? fmt(p.requests) + ' requests · ' : metric(g) && (!cost || priced(p)) ? percent(100 * metric(p) / metric(g)) + ' of ' + unit + ' · ' : ''}
          ${chartMetric ? main(p) + (cost ? '' : ' tokens') : cost ? tokens(p.tokens) + ' tokens' : dollars(p)}${p.unpriced && priced(p) ? ' · partial pricing' : ''}
        </div>`).join('')}
      </div>
      <div class="u-chart"><h3>${d.hourly ? 'Hourly' : 'Daily'} ${selector} <small>${esc(d.timeZone)}</small></h3>
      ${options}${chart ? `<div class="empty">${chart}</div>` : '<div id="usageCharts"></div>'}</div>
    </div>
    <div class="u-note">Standard API estimates · ${fmt(g.long)} long-context requests${g.unpriced ? ` · <span class="warn">${fmt(g.unpriced)} unpriced requests excluded from dollar amounts</span>` : ''}${d.omitted ? ` · ${fmt(d.omitted)} missing timestamps` : ''}</div>
    ${comparing ? comparisonTable(lines, g) : ''}
    ${g.requests ? composition(g, onlyAntigravity(providers.map(p => p.label))) : ''}
    ${cost ? costCards(g) : ''}`;
    if (!chart) plot(d, lines, split, stackModels ? modelNames : []);
    for (const input of document.querySelectorAll('.plot-options input')) {
      input.onchange = () => {
        if (input.id === 'splitLines') splitLines = input.checked;
        else stackModels = input.checked;
        summary(d);
        $('#' + input.id).focus({ preventScroll:true });
      };
    }
    if (comparing) $('#compareMeasure').onchange = e => {
      chartMetric = e.target.value;
      history.replaceState(null, '', address());
      summary(d);
      $('#compareMeasure').focus({ preventScroll:true });
    };
  }
  function comparisonTable(lines, g) {
    const overlap = lines.reduce((sum,p) => sum + p.requests, 0) > g.requests;
    return `<div class="compare-stats"><table><thead><tr><th>Selection</th>
      ${['Sessions','Requests','Tokens','List cost','Fresh input','Cache reads','Cache writes','Output','Cache savings','Instructions'].map(k => `<th class="num">${k}</th>`).join('')}
      </tr></thead><tbody>${lines.map(p => `<tr><td><i style="--line:${p.color}"></i>${p.name} <small>${p.kind}</small></td>
      <td class="num">${fmt(p.sessions)}</td><td class="num">${fmt(p.requests)}</td><td class="num">${tokens(p.tokens)}</td>
      <td class="num">${dollars(p)}${p.unpriced && priced(p) ? ' *' : ''}</td>
      ${['i','cr','cc','o'].map(k => `<td class="num">${mode === 'cost' ? priced(p) ? costUSD(p.cost[k]) : '–' : tokens(p.cls[k])}</td>`).join('')}
      <td class="num">${priced(p) ? costUSD(p.savings) : '–'}</td>
      <td class="num">${mode === 'cost' ? priced(p) ? instructionCost(p) : '–' : tokens(p.agents + p.claude)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="u-note">${overlap ? 'Selections overlap. ' : ''}Combined totals count each request once. Each line includes all matching requests within the selected scope.</p>`;
  }

  function costCards(g) {
    const available = g.requests > g.unpriced;
    return `<div class="cost-summary">
      <article><h3>Estimated instruction overhead</h3>
        <strong>${available ? instructionCost(g) : '–'}</strong>
        <small>${g.agents || g.claude ? 'Included in input costs · ' + kfmt(g.agents + g.claude) + ' tokens across requests' : 'No recorded instruction text'}</small>
        ${['agents','claude'].map(k => `<div class="cost-line">${k.toUpperCase()}.md
          ${g[k] ? ' · ' + kfmt(g[k]) + ' tok' : ''}<b>${available && g[k] ? costUSD(g[k+'USD']) : '–'}</b></div>`).join('')}
        <small>${g.covered ? 'Peak ' + fmt(g.peak) + ' tokens per request · observed in ' + fmt(g.covered) + ' requests' : 'Only observed instructions are counted.'}</small>
      </article>
      ${shared() ? `<article><h3>Shared usage</h3>
        <p>Workstations share token counts and instruction estimates. All repositories except Sonde and Burnboard appear as Other.</p>
        <small>Session details, saved Claude estimates and account limits stay local.</small></article>` :
        `<article><h3>Claude Code estimate</h3>
        <strong>${g.snapshots ? costUSD(g.reported) : '–'}</strong>
        <small>${g.snapshots ? fmt(g.snapshots) + ' saved session estimates, including any without token records' : 'No Claude estimates in this selection'}</small>
        ${g.partial ? `<small class="warn">${g.partial} partial snapshots</small>` : ''}
        <p class="cost-info">Claude can include additional model calls. This figure is separate from the calculated total. Codex and Antigravity provide token counts only.</p>
      </article>`}</div>
      <details class="cost-info"><summary>Estimates only · How costs are calculated</summary>
      <p>Requests are grouped by their local date. Cache savings compare the cost of fresh input with actual cache reads and writes, including write premiums. Each recorded request uses its model’s standard list rates, including applicable long-context rates. Cache reads count toward prompt size. Of ${fmt(g.cls.cc)} write tokens, ${fmt(g.cls.ccLong)} used the longer duration. Unknown write durations use the shorter rate. Codex writes require explicit evidence. Antigravity does not report writes.</p>
      <p>Instruction totals use about four characters per token or the optional local Codex tokenizer. Estimates assume the text stays in the prompt and uses available cached input first. A dash means unavailable. Missing files, partial reads and compaction can affect this estimate. Prompt rows group selected requests by the opening prompt. Command rows share new tokens and omit cache reads.</p>
      <p>Claude’s latest saved estimate can cover different activity or rates. It appears only for complete sessions in the selected range. Day rows omit estimates spanning multiple days. Neither figure measures plan credits or invoices. Standard prices checked December 23, 2026 against <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener">OpenAI</a> and <a href="https://platform.claude.com/docs/en/about-claude/pricing" target="_blank" rel="noopener">Anthropic</a>, and December 26, 2026 against <a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noopener">Google</a>.</p></details>`;
  }

  function renderCostRows() {
    if (!costData) return;
    const { group, rows } = costData;
    const command = group === 'command', cost = mode === 'cost';
    const q = $('#costSearch').value.toLowerCase();
    const sort = $('#costSort').value;
    const value = r => sort === 'tokens' ? r.tokens : sort === 'date' ? r.at : sort === 'instructions' ? r.agentsUSD + r.claudeUSD
      : sort === 'peak' ? r.peak : sort === 'reported' ? r.reported : sort === 'reads' ? r.cost.cr : sort === 'writes' ? r.cost.cc : r.cost.total;
    const found = rows.filter(r => (cost || r.tokens || r.calls) &&
      (!q || [r.at != null ? day(r.at) : r.label, r.repo, r.id].some(x => x?.toLowerCase().includes(q)))).sort((a,b) => value(b) - value(a));
    const columns = (costData.comparisons || []).map((line, i) => ({
      ...line, color:BurnboardCompare.color(i), byLabel:new Map(line.rows.map(row => [row.label,row])),
    }));
    const antigravity = onlyAntigravity(costData.providers.map(p => p.label));
    const unknown = (r, k) => k === 'cc' && !r.cls.cc && (antigravity || r.source === 'antigravity' ||
      group === 'model' && vendorForModel(r.label) === 'antigravity');
    const classes = costClasses.filter(([k]) => !command || k !== 'cr');
    const label = r => {
      if (group === 'day') return day(r.at);
      if (group === 'session') return `<button class="cost-link" data-cost-id="${attr(r.id)}">${esc(short(r.label, 100))}</button>
        <small>${esc(r.repo || r.source)} · ${esc(localDateTime(r.startedAt))} · ${esc(r.id.slice(0,8))}</small>`;
      if (command) return esc(r.label);
      if (group === 'model') return `<span class="u-model">${mark(vendorForModel(r.label))}${esc(r.label)}</span>`;
      return esc(short(r.label, 140));
    };
    $('#costRows').innerHTML = `${command ? '<p class="cost-info">Estimated shares of fresh input, cache writes and output. Shared cache reads and requests without tools stay in the session total.</p>' : ''}
      <div class="scroll"><table><thead><tr><th>#</th><th>${costNames[group]}</th>
        ${columns.map(c => `<th class="num compare-column"><i style="--line:${c.color}"></i>${esc(c.label)}</th>`).join('')}
        <th class="num">${command ? 'Calls' : 'Sessions'}</th>
        <th class="num">List cost</th><th class="num">Share of ${cost ? 'cost' : 'tokens'}</th><th class="num">Tokens</th>
        ${cost ? classes.map(([,name]) => `<th class="num">${name}</th>`).join('') : ''}
        ${command || !cost ? '' : '<th class="num">Instructions</th>' + (shared() ? '' : '<th class="num">Claude estimate</th>')}</tr></thead><tbody>
      ${found.slice(0, costLimit).map((r, index) => {
        const share = metric(costData.grand) && (!cost || priced(r)) ? 100 * metric(r) / metric(costData.grand) : null;
        const barColor = group === 'model' ? color(vendorForModel(r.label)) : 'var(--accent)';
        const main = `<tr><td>${index + 1}</td><td title="${attr(r.at != null ? day(r.at) : r.label)}">${label(r)}
          ${share ? `<div class="u-share" style="background:${barColor};width:${share}%"></div>` : ''}</td>
          ${columns.map(c => {
            const cell = c.byLabel.get(r.label);
            const width = cell && metric(r) ? 100 * metric(cell) / metric(r) : 0;
            return `<td class="num">${!cell ? '–' : cost ? dollars(cell) + (cell.unpriced && priced(cell) ? ' *' : '') : tokens(cell.tokens)}
              ${width ? `<div class="u-share" style="background:${c.color};width:${width}%"></div>` : ''}</td>`;
          }).join('')}
          <td class="num">${fmt(command ? r.calls : r.sessions)}</td>
          <td class="num">${dollars(r)}${r.unpriced && priced(r) ? `<small>${fmt(r.unpriced)} unpriced</small>` : ''}</td>
          <td class="num">${share == null ? '–' : percent(share)}</td>
          <td class="num" title="${fmt(r.tokens)}">${tokens(r.tokens)}</td>`;
        if (!cost) return main + '</tr>';
        return main + `
          ${classes.map(([k]) => `<td class="num">${priced(r) && !unknown(r, k) ? costUSD(r.cost[k]) : '–'}<small>${r.cls[k] ? kfmt(r.cls[k]) + ' tok' : ''}</small></td>`).join('')}
          ${command ? '' : `<td class="num">${priced(r) ? instructionCost(r) : '–'}<small>${r.peak ? (sort === 'peak' ? 'Peak ' + fmt(r.peak) : kfmt(r.agents + r.claude)) + ' tok' : ''}</small></td>
            ${shared() ? '' : `<td class="num">${r.snapshots ? costUSD(r.reported) : '–'}<small>${r.snapshots ? fmt(r.snapshots) + ' saved' : ''}${r.partial ? ' · partial' : ''}</small></td>`}`}</tr>`;
      }).join('')}</tbody></table></div>
      ${!found.length ? '<div class="empty">No matching rows.</div>' : ''}
      ${found.length > costLimit ? `<button id="costMore">Show more · ${fmt(found.length - costLimit)} remaining</button>` : ''}`;
  }
  async function loadCost() {
    const serial = ++costLoad;
    clearTimeout(costPoll);
    if (!shared() || !costData || $('#usageReport').hidden) sync.hidden = true;
    if (mode === 'limits') return limits(pendingSnap || lastSnap);
    const report = $('#usageReport');
    report.setAttribute('aria-busy', 'true');
    $('#usageStatus').textContent = report.hidden ? 'Loading usage…' : '';
    costData = null;
    const model = $('#costModel').value, effort = $('#costEffort').value, repo = $('#costRepo').value;
    const route = shared() ? '/api/pilot/usage' : '/api/cost';
    const station = scope.value.startsWith('group:') ? '&team=' + encodeURIComponent(scope.value.slice(6))
      : shared() && scope.value !== 'team' ? '&station=' + encodeURIComponent(scope.value) : '';
    const lines = keys.map(key => '&compare=' + encodeURIComponent(key)).join('');
    const url = route + '?group=' + costGroup + '&by=request&range=' + range +
      ($('#costSub').checked ? '&subagents=1' : '') + facetQS(model, effort, repo) + station + lines;
    try {
      const res = await fetch(url);
      if (serial !== costLoad) return;
      if (res.status === 404) {
        report.hidden = true;
        $('#usageStatus').textContent = 'Restart Burnboard to load the new cost API.';
        return;
      }
      if (!res.ok && keys.length) {
        report.hidden = true;
        $('#usageStatus').textContent = 'Comparison unavailable. Remove invalid lines or check Teams.';
        return;
      }
      if (!res.ok && scope.value.startsWith('group:')) {
        report.hidden = true;
        $('#usageStatus').textContent = 'Team unavailable. Select another scope or check Teams.';
        return;
      }
      if (!res.ok) throw Error(res.status);
      const d = await res.json();
      if (serial !== costLoad) return;
      if (d.building) {
        report.hidden = true;
        $('#usageStatus').textContent = `Building history… ${d.progress.done} / ${d.progress.total} sessions`;
        costPoll = setTimeout(loadCost, 1500);
        return;
      }
      if (keys.length && !d.comparisons) throw Error('Comparison unavailable');
      if (shared()) showHealth(d.pilot);
      showAntigravity(d.facets.modelGroups?.some(g => g.id === 'antigravity'));
      fillModelFacet($('#costModel'), d.facets, model, true);
      fillFacet($('#costEffort'), d.facets.efforts, effort, 'all efforts');
      fillRepoFacet($('#costRepo'), d.facets.repos, repo);
      costData = d;
      costLimit = 100;
      $('#usageStatus').textContent = '';
      report.hidden = false;
      report.setAttribute('aria-busy', 'false');
      summary(d);
      renderCostRows();
    } catch (e) {
      if (serial !== costLoad) return;
      costData = null;
      report.hidden = true;
      $('#usageStatus').textContent = 'Could not load usage. Refresh to retry.';
    } finally {
      if (serial === costLoad && report.hidden) sync.hidden = true;
    }
  }
  for (const id of ['costRepo','costModel','costEffort','costSub']) $('#' + id).addEventListener('change', loadCost);
  $('#costRefresh').addEventListener('click', loadCost);
  $('#costGroup').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    costGroup = b.dataset.group;
    activate('costGroup', 'group', costGroup);
    $('#costSearch').value = '';
    updateSort();
    loadCost();
  });
  $('#costSearch').addEventListener('input', renderCostRows);
  $('#costSort').addEventListener('change', renderCostRows);
  $('#costRows').addEventListener('click', e => {
    const link = e.target.closest('[data-cost-id]');
    if (link) openDetail(link.dataset.costId);
    if (e.target.id === 'costMore') { costLimit += 100; renderCostRows(); }
  });


  function limits(snap) {
    if (mode !== 'limits') return;
    const agents = agentLimits(snap || {});
    const ids = srcFilter ? [srcFilter] : ['codex', 'claude', ...(antigravityShown() ? ['antigravity'] : [])];
    const rl = snap?.rateLimits;
    $('#usageLimits').innerHTML = `<div class="cost-summary">${ids.map(id => {
        const agent = agents.find(a => a.id === id);
        const plan = id === 'codex' && rl?.plan_type
          ? `<small>Plan · ${esc(rl.plan_type)}${rl.credits?.balance != null ? ` · ${fmt(rl.credits.balance)} credits` : ''}</small>` : '';
        const name = `<h3 class="u-model">${provider(id)}</h3>${plan}`;
        if (!agent) return `<article>${name}<p>No recorded limits.</p>${id === 'antigravity' ? '<small>Antigravity does not save its quota locally. Run <code>agy usage</code> to see it.</small>' : ''}</article>`;
        const at = agent.observedAt || (snap.rateLimitsAt && localDateTime(snap.rateLimitsAt));
        return `<article>${name}
          ${agent.windows.map(w => {
            const reset = untilReset(w.resets_at);
            const pct = typeof w.used_percent === 'number' ? Math.max(0, Math.min(100, w.used_percent)) : null;
            return `<div class="u-window">${limitWindowText(w)}
              ${pct == null ? '' : `<progress value="${pct}" max="100" aria-label="Used for ${winLabel(w.window_minutes)}"></progress><small>${pct}% used</small>`}
              ${reset ? `<small>${reset === 'now' ? 'Reset time has passed' : 'Resets in ' + reset}</small>` : ''}</div>`;
          }).join('')}
          <small>${agent.stale ? 'Stale · ' : ''}${at ? 'Observed ' + esc(at) : ''}</small></article>`;
      }).join('')}</div>`;
  }
  function activate(id, key, value) {
    for (const b of $('#' + id).children) {
      const active = b.dataset[key] === value;
      b.classList.toggle('on', active);
      b.setAttribute('aria-pressed', active);
    }
  }
  function updateSort() {
    for (const option of $('#costSort').options) {
      option.hidden = shared() && option.value === 'reported' ? true : option.value === 'date' ? costGroup !== 'day'
        : (!['cost','tokens'].includes(option.value) && mode !== 'cost') ||
          (costGroup === 'command' && ['reported','instructions','peak','reads'].includes(option.value));
    }
    $('#costSort').value = costGroup === 'day' ? 'date' : mode;
  }
  async function open(next, reload = true) {
    const serial = ++opening;
    await ready;
    if (serial !== opening) return;
    const params = new URLSearchParams(location.hash.split('?')[1]);
    const target = params.get('scope') || '';
    const nextKeys = params.getAll('compare');
    const nextPage = nextKeys.length ? curTab : 'usage';
    const switching = page !== nextPage || !!keys.length !== !!nextKeys.length;
    if (reload) {
      ++costLoad;
      clearTimeout(costPoll);
      $('#usageReport').hidden = true;
      $('#usageStatus').textContent = 'Loading usage…';
      const hash = location.hash;
      try { await refreshTeams(target, serial); }
      catch {
        if (serial !== opening || location.hash !== hash) return;
        if (target || nextKeys.length) {
          $('#usageReport').hidden = true;
          $('#usageStatus').textContent = 'Could not load teams. Reload to retry.';
          return;
        }
      }
      if (serial !== opening || location.hash !== hash) return;
      if ((target || nextKeys.length) && !pilotEnabled) {
        $('#usageReport').hidden = true;
        $('#usageStatus').textContent = 'Team sharing is unavailable.';
        return;
      }
    }
    if ((nextKeys.length || target) && (!target || ![...scope.options].some(o => o.value === target))) {
      $('#usageStatus').textContent = 'Comparison scope unavailable. Choose a shared scope.';
      return;
    }
    page = nextPage;
    keys = nextKeys;
    if (switching || params.has('overview')) {
      chartMetric = page === 'economy' ? 'cr' : '';
      costGroup = BurnboardCompare.views[page][1];
      $('#costSearch').value = '';
    }
    if (reload && keys.length && params.get('measure') === 'requests') {
      chartMetric = 'requests';
      costGroup = 'station';
    }
    if ([...$('#costRange').children].some(b => b.dataset.range === params.get('range'))) range = params.get('range');
    if (reload && params.has('overview')) {
      range = '30d';
      costGroup = 'model';
      lastScope = '';
      if (srcFilter) $('#srcSeg button[data-src=""]').click();
      params.delete('overview');
      history.replaceState(null, '', '#usage?' + params);
    }
    const previous = mode;
    mode = next === 'cost' || (next === 'limits' && page === 'usage') ? next : 'tokens';
    activate('usageMode', 'mode', mode);
    activate('costRange', 'range', range);
    activate('costGroup', 'group', costGroup);
    $('#usageHistory').hidden = $('#costRange').hidden = $('#costRefresh').hidden = mode === 'limits';
    $('#usageLimits').hidden = mode !== 'limits';
    if (reload || previous === 'limits' || mode === 'limits') showScope(target);
    controls();
    if (mode !== previous || switching) updateSort();
    if (reload || !costData || previous === 'limits' || mode === 'limits') loadCost();
    else { summary(costData); renderCostRows(); }
  }
  $('#costRange').onclick = e => {
    if (!e.target.dataset.range) return;
    range = e.target.dataset.range;
    history.replaceState(null, '', address());
    if (keys.length) BurnboardCompare.navigation(keys, scope.value, mode, range);
    activate('costRange', 'range', range);
    loadCost();
  };
  $('#usageMode').onclick = e => {
    const next = e.target.dataset.mode;
    if (!next || next === mode) return;
    chartMetric = '';
    history.replaceState(null, '', address(next));
    open(next, false);
  };
  $('#usageExplore').onclick = () => {
    trModel = $('#costModel').value;
    trEffort = $('#costEffort').value;
    trRepo = $('#trRepo').value = $('#costRepo').value;
    trendSub = $('#subToggle').checked = $('#costSub').checked;
    trendEntity = null;
    trendEntityDropped = '';
    trendData = null;
    setUnit(mode === 'cost' ? 'usd' : 'tok');
  };
  setInterval(() => {
    if (shared() && !$('#tab-usage').hidden && !document.hidden && costData) loadCost();
  }, 60000);
  function leave() {
    ++opening;
    ++costLoad;
    clearTimeout(costPoll);
    BurnboardCompare.navigation();
  }
  return { open, limits, load: loadCost, ready, leave };
} };
