'use strict';

// Mount after the dashboard helpers and provider marks are initialized.
window.BurnboardUsage = { mount() {
  const costNames = { station: 'Workstation', model: 'Model', day: 'Day', repo: 'Repository', session: 'Session', command: 'Command', prompt: 'Opening request' };
  let mode = 'tokens', range = '30d', costGroup = 'model';
  let costData = null, costLimit = 100, costLoad = 0, costPoll;
  const scope = $('#pilotScope');
  const shared = () => !!scope.value && mode !== 'limits';
  let pilotEnabled = false, lastScope = '';
  const ready = fetch('/api/pilot').then(r => r.ok ? r.json() : null).then(info => {
    if (!info?.enabled) return;
    pilotEnabled = true;
    $('#teamsTab').hidden = false;
    for (const device of info.stations) scope.add(new Option(device.name, device.name));
  }).catch(() => {});

  let opening = 0;
  async function refreshTeams(target, serial) {
    if (!pilotEnabled) return;
    const res = await fetch('/api/pilot/teams?list=1');
    if (!res.ok) throw Error('Team list unavailable');
    const teams = await res.json();
    if (serial !== opening || (new URLSearchParams(location.hash.split('?')[1]).get('scope') || '') !== target) return;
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
    $('#pilotStatus').hidden = !shared();
    for (const b of $('#costGroup').children) {
      b.hidden = b.dataset.group === 'station' ? !shared() : shared() && ['session','command','prompt'].includes(b.dataset.group);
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
  function address(selectedMode = mode) {
    const params = new URLSearchParams();
    if (selectedMode !== 'tokens') params.set('mode', selectedMode);
    if (scope.value) params.set('scope', scope.value);
    return '#usage' + (params.size ? '?' + params : '');
  }
  scope.onchange = () => {
    history.replaceState(null, '', address());
    open(mode);
  };
  function showHealth(info) {
    $('#pilotStatus').innerHTML = '<a href="#teams">Manage teams</a>' +
      (info.paused ? '<b class="stale">Sync paused</b>' : '') + info.stations.map(s => {
      const label = s.scanned ? new Date(s.scanned).toLocaleString() : 'Awaiting first sync';
      return `<span class="${s.stale ? 'stale' : ''}"><b>${esc(s.name)}</b> ${s.stale && s.scanned ? 'Stale · ' : ''}${esc(label)}</span>`;
    }).join('') + `<span>${fmt(info.duplicates)} duplicate requests excluded across history</span>`;
  }

  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  const tokens = n => compact.format(Math.round(n));
  const color = id => id === 'claude' ? '#e8875a' : id === 'codex' ? 'var(--fg)' : 'var(--purple)';
  const mark = id => id === 'claude' ? CLAUDE_MARK : id === 'codex' ? OPENAI_MARK : '';
  const provider = id => mark(id) + esc(SRC_LABEL[id] || id);
  const metric = r => mode === 'cost' ? r.cost.total : r.tokens;
  const priced = r => (r.calls || r.requests) > r.unpriced;
  const dollars = r => priced(r) ? costUSD(r.cost.total) : r.unpriced ? 'Unpriced' : '–';
  const percent = n => n > 0 && n < .1 ? '&lt;0.1%' : n.toFixed(1) + '%';
  const date = (at, options) => new Date(at).toLocaleString('en-US', { timeZone: costData.timeZone, ...options });
  const day = at => date(at, { month: 'short', day: 'numeric', year: 'numeric' });

  function plot({ series, providers, hourly }) {
    const amount = v => (mode === 'cost' ? v?.usd : v?.tokens) || 0;
    const format = mode === 'cost' ? costUSD : tokens;
    const last = series.length - 1;
    const x = i => last ? i * 100 / last : 50;
    const clock = { hour: 'numeric', minute: '2-digit' };
    const stamp = at => date(at, hourly ? clock : { month: 'short', day: 'numeric' });
    const peak = series.reduce((max, s) => Math.max(max, ...Object.values(s.values).map(amount)), 0);
    const scale = 10 ** Math.floor(Math.log10(peak || 1));
    const ceiling = Math.ceil(peak / scale * 2) / 2 * scale || 1;
    const lines = providers.filter(p => mode !== 'cost' || priced(p)).map(p => {
      const points = series.map((s, i) => [x(i) * 8, 200 * (1 - amount(s.values[p.label]) / ceiling)]);
      const path = smoothSvgPath(points, 0, 200);
      return `<g style="color:${color(p.label)}">
        <path d="${path} L800 200 L0 200 Z" fill="currentColor" opacity=".085"/>
        <path d="${path}" stroke="currentColor" fill="none" stroke-width="2.2" vector-effect="non-scaling-stroke"/>
        ${last ? '' : `<circle cx="400" cy="${points[0][1]}" r="4" fill="currentColor"/>`}</g>`;
    }).join('');
    const el = $('#usagePlot');
    el.innerHTML = [0, 1, 2, 3].map(i =>
      `<span class="u-grid" style="top:${i * 100/3}%"><span>${format(ceiling * (3-i)/3)}</span></span>`).join('') +
      `<svg viewBox="0 0 800 200" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>
      <div class="u-dates">${[...new Set([0, Math.round(last/2), last])].map(i => `<span>${stamp(series[i].at)}</span>`).join('')}</div>
      <div id="usageCursor" hidden></div><div id="usageTip" hidden></div>`;
    const tip = $('#usageTip'), cursor = $('#usageCursor');
    let index = last;
    function show(i) {
      index = Math.max(0, Math.min(i, last));
      const { at, values } = series[index];
      const title = hourly ? date(at, { month: 'short', day: 'numeric', ...clock }) + ' – ' + stamp(at + 3600000) : day(at);
      let total = 0, unpriced = 0, requests = 0;
      function display(value, count, unknown) {
        if (mode !== 'cost' || !unknown) return format(value);
        return unknown === count ? 'Unpriced' : format(value) + ' *';
      }
      const rows = providers.map(p => {
        const v = values[p.label] || { unpriced: 0, requests: 0 };
        total += amount(v);
        unpriced += v.unpriced;
        requests += v.requests;
        return `<div>${provider(p.label)}<b>${display(amount(v), v.requests, v.unpriced)}</b></div>`;
      });
      tip.innerHTML = `<span>${title}</span>${rows.join('')}<div>Total<b>${display(total, requests, unpriced)}</b></div>` +
        (unpriced && mode === 'cost' ? `<small>* ${fmt(unpriced)} unpriced requests</small>` : '');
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

  function composition(g) {
    const { i, cr, cc, o } = g.cls;
    const missing = g.tokens - i - cr - cc - o;
    const cost = mode === 'cost';
    const values = cost ? costClasses.map(([key, label, c]) => [label, g.cost[key], key === 'cr' ? 'dim' : c, g.cls[key]]) : [
      ['Fresh input', i, 'accent'], ['Cache read', cr, 'dim'], ['Cache write', cc, 'yellow'],
      ['Thinking', g.reasoning, 'purple'], ['Other output', o - g.reasoning, 'green'],
    ];
    if (!cost && missing > 0) values.push(['Unclassified', missing, 'red']);
    const amount = n => priced(g) ? costUSD(n) : '–';
    const totals = cost ? values.map(([k, v, , count]) => [k, amount(v), count]) : [
      ['Processed tokens', tokens(g.tokens)], ['Cached input', tokens(cr)], ['Fresh input', tokens(i)], ['Output', tokens(o)],
    ];
    totals.push(['Est. cache savings', amount(g.savings)]);
    return `<div class="u-totals">${totals.map(([k, v, count]) =>
        `<div>${k}<strong>${v}</strong>${count == null ? '' : `<small>${tokens(count)} tokens</small>`}</div>`).join('')}</div>
      <h3>${cost ? 'Share of cost' : 'Tokens'} by type</h3>
      <div class="u-mix">${values.filter(([,n]) => n > 0).map(([, n, c]) =>
        `<i style="flex:${n / (metric(g) || 1)};background:var(--${c})"></i>`).join('')}</div>
      <div class="u-key">${values.map(([k, n, c, count]) => `<span title="${fmt(count ?? n)} tokens">
        <i style="background:var(--${c})"></i>${k} <b>${cost ? (metric(g) ? percent(100*n/metric(g)) : '–') : tokens(n)}</b></span>`).join('')}</div>`;
  }

  function summary(d) {
    const { grand: g, providers } = d;
    const cost = mode === 'cost';
    const sessions = providers.reduce((n, p) => n + p.sessions, 0);
    const unit = cost ? 'list cost' : 'tokens';
    const main = r => cost ? dollars(r) : tokens(r.tokens);
    const chart = !g.requests ? (!cost && g.snapshots ? 'Only saved estimates are available. Switch to Cost to see them.' : 'No recorded requests in this selection.') : cost && !priced(g) ? 'No priced requests in this selection.' : '';
    $('#costSummary').innerHTML = `<div class="u-hero">
      <div><strong class="u-main">${main(g)}</strong>
        <div>${fmt(sessions)} sessions · ${fmt(g.requests)} requests</div>
        ${providers.map(p => `<div class="u-provider" style="--vendor:${color(p.label)}">
          <div><i></i>${provider(p.label)} <small>${fmt(p.sessions)} sessions</small><b>${main(p)}</b></div>
          ${metric(g) && (!cost || priced(p)) ? percent(100 * metric(p) / metric(g)) + ' of ' + unit + ' · ' : ''}
          ${cost ? tokens(p.tokens) + ' tokens' : dollars(p)}${p.unpriced && priced(p) ? ' · partial pricing' : ''}
        </div>`).join('')}
      </div>
      <div class="u-chart"><h3>${d.hourly ? 'Hourly' : 'Daily'} ${cost ? 'estimated cost' : 'processed tokens'} <small>${esc(d.timeZone)}</small></h3>
      ${chart ? `<div class="empty">${chart}</div>` : '<div id="usagePlot" role="slider" tabindex="0" aria-label="Usage by provider" aria-valuemin="0"></div>'}</div>
    </div>
    <div class="u-note">Standard API estimates · ${fmt(g.long)} long-context requests${g.unpriced ? ` · <span class="warn">${fmt(g.unpriced)} unpriced requests excluded from dollar amounts</span>` : ''}${d.omitted ? ` · ${fmt(d.omitted)} missing timestamps` : ''}</div>
    ${g.requests ? composition(g) : ''}
    ${cost ? costCards(g) : ''}`;
    if (!chart) plot(d);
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
        <p>Both workstations share token counts and instruction estimates. All repositories except Sonde and Burnboard appear as Other.</p>
        <small>Session details, saved Claude estimates and account limits stay local.</small></article>` :
        `<article><h3>Claude Code estimate</h3>
        <strong>${g.snapshots ? costUSD(g.reported) : '–'}</strong>
        <small>${g.snapshots ? fmt(g.snapshots) + ' saved session estimates, including any without token records' : 'No Claude estimates in this selection'}</small>
        ${g.partial ? `<small class="warn">${g.partial} partial snapshots</small>` : ''}
        <p class="cost-info">Claude can include additional model calls. This figure is separate from the calculated total. Codex provides token counts only.</p>
      </article>`}</div>
      <details class="cost-info"><summary>Estimates only · How costs are calculated</summary>
      <p>Requests are grouped by their local date. Cache savings compare the cost of fresh input with actual cache reads and writes, including write premiums. Each recorded request uses its model’s standard list rates, including applicable long-context rates. Cache reads count toward prompt size. Of ${fmt(g.cls.cc)} write tokens, ${fmt(g.cls.ccLong)} used the longer duration. Unknown write durations use the shorter rate. Codex writes require explicit evidence.</p>
      <p>Instruction totals use about four characters per token or the optional local Codex tokenizer. Estimates assume the text stays in the prompt and uses available cached input first. A dash means unavailable. Missing files, partial reads and compaction can affect this estimate. Prompt rows group selected requests by the opening prompt. Command rows share new tokens and omit cache reads.</p>
      <p>Claude’s latest saved estimate can cover different activity or rates. It appears only for complete sessions in the selected range. Day rows omit estimates spanning multiple days. Neither figure measures plan credits or invoices. Standard prices checked December 23, 2026 against <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener">OpenAI</a> and <a href="https://platform.claude.com/docs/en/about-claude/pricing" target="_blank" rel="noopener">Anthropic</a>.</p></details>`;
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
      <div class="scroll"><table><thead><tr><th>#</th><th>${costNames[group]}</th><th class="num">${command ? 'Calls' : 'Sessions'}</th>
        <th class="num">List cost</th><th class="num">Share of ${cost ? 'cost' : 'tokens'}</th><th class="num">Tokens</th>
        ${cost ? classes.map(([,name]) => `<th class="num">${name}</th>`).join('') : ''}
        ${command || !cost ? '' : '<th class="num">Instructions</th>' + (shared() ? '' : '<th class="num">Claude estimate</th>')}</tr></thead><tbody>
      ${found.slice(0, costLimit).map((r, index) => {
        const share = metric(costData.grand) && (!cost || priced(r)) ? 100 * metric(r) / metric(costData.grand) : null;
        const barColor = group === 'model' ? color(vendorForModel(r.label)) : 'var(--accent)';
        const main = `<tr><td>${index + 1}</td><td title="${attr(r.at != null ? day(r.at) : r.label)}">${label(r)}
          ${share ? `<div class="u-share" style="background:${barColor};width:${share}%"></div>` : ''}</td>
          <td class="num">${fmt(command ? r.calls : r.sessions)}</td>
          <td class="num">${dollars(r)}${r.unpriced && priced(r) ? `<small>${fmt(r.unpriced)} unpriced</small>` : ''}</td>
          <td class="num">${share == null ? '–' : percent(share)}</td>
          <td class="num" title="${fmt(r.tokens)}">${tokens(r.tokens)}</td>`;
        if (!cost) return main + '</tr>';
        return main + `
          ${classes.map(([k]) => `<td class="num">${priced(r) ? costUSD(r.cost[k]) : '–'}<small>${r.cls[k] ? kfmt(r.cls[k]) + ' tok' : ''}</small></td>`).join('')}
          ${command ? '' : `<td class="num">${priced(r) ? instructionCost(r) : '–'}<small>${r.peak ? (sort === 'peak' ? 'Peak ' + fmt(r.peak) : kfmt(r.agents + r.claude)) + ' tok' : ''}</small></td>
            ${shared() ? '' : `<td class="num">${r.snapshots ? costUSD(r.reported) : '–'}<small>${r.snapshots ? fmt(r.snapshots) + ' saved' : ''}${r.partial ? ' · partial' : ''}</small></td>`}`}</tr>`;
      }).join('')}</tbody></table></div>
      ${!found.length ? '<div class="empty">No matching rows.</div>' : ''}
      ${found.length > costLimit ? `<button id="costMore">Show more · ${fmt(found.length - costLimit)} remaining</button>` : ''}`;
  }
  async function loadCost() {
    const serial = ++costLoad;
    clearTimeout(costPoll);
    if (mode === 'limits') return limits(lastSnap);
    const report = $('#usageReport');
    report.setAttribute('aria-busy', 'true');
    $('#usageStatus').textContent = report.hidden ? 'Loading usage…' : '';
    costData = null;
    const model = $('#costModel').value, effort = $('#costEffort').value, repo = $('#costRepo').value;
    const route = shared() ? '/api/pilot/usage' : '/api/cost';
    const station = scope.value.startsWith('group:') ? '&team=' + encodeURIComponent(scope.value.slice(6))
      : shared() && scope.value !== 'team' ? '&station=' + encodeURIComponent(scope.value) : '';
    const url = route + '?group=' + costGroup + '&by=request&range=' + range +
      ($('#costSub').checked ? '&subagents=1' : '') + facetQS(model, effort, repo) + station;
    try {
      const res = await fetch(url);
      if (serial !== costLoad) return;
      if (res.status === 404) {
        report.hidden = true;
        $('#usageStatus').textContent = 'Restart Burnboard to load the new cost API.';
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
      if (shared()) showHealth(d.pilot);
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
    const ids = srcFilter ? [srcFilter] : ['codex', 'claude'];
    $('#usageLimits').innerHTML = `<p class="cost-info">Latest account limits from local activity. These update as new observations arrive.</p>
      <div class="cost-summary">${ids.map(id => {
        const agent = agents.find(a => a.id === id);
        const name = `<h3 class="u-model">${provider(id)}</h3>`;
        if (!agent) return `<article>${name}<p>No recorded limits.</p></article>`;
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
    const target = new URLSearchParams(location.hash.split('?')[1]).get('scope') || '';
    if (reload) {
      const hash = location.hash;
      try { await refreshTeams(target, serial); }
      catch {
        if (serial !== opening || location.hash !== hash) return;
        if (target.startsWith('group:')) {
          $('#usageReport').hidden = true;
          $('#usageStatus').textContent = 'Could not load teams. Reload to retry.';
          return;
        }
      }
      if (serial !== opening || location.hash !== hash) return;
      if (target.startsWith('group:') && !pilotEnabled) {
        $('#usageReport').hidden = true;
        $('#usageStatus').textContent = 'Team sharing is unavailable.';
        return;
      }
    }
    if (reload && new URLSearchParams(location.hash.split('?')[1]).has('overview')) {
      range = '30d';
      costGroup = 'model';
      lastScope = '';
      if (srcFilter) $('#srcSeg button[data-src=""]').click();
      history.replaceState(null, '', '#usage?mode=cost&scope=' + encodeURIComponent(target));
    }
    const previous = mode;
    mode = ['cost','limits'].includes(next) ? next : 'tokens';
    activate('usageMode', 'mode', mode);
    activate('costRange', 'range', range);
    activate('costGroup', 'group', costGroup);
    $('#usageHistory').hidden = $('#costRange').hidden = $('#costRefresh').hidden = mode === 'limits';
    $('#usageLimits').hidden = mode !== 'limits';
    if (reload || previous === 'limits' || mode === 'limits') showScope(target);
    if (mode !== previous) updateSort();
    if (reload || !costData || previous === 'limits' || mode === 'limits') loadCost();
    else { summary(costData); renderCostRows(); }
  }
  $('#costRange').onclick = e => {
    if (!e.target.dataset.range) return;
    range = e.target.dataset.range;
    activate('costRange', 'range', range);
    loadCost();
  };
  $('#usageMode').onclick = e => {
    const next = e.target.dataset.mode;
    if (!next || next === mode) return;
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
  return { open, limits, load: loadCost, ready };
} };
