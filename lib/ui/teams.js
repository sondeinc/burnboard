'use strict';

window.BurnboardTeams = { mount(ready) {
  const root = $('#tab-teams'), dialog = $('#teamEditor'), form = $('#teamForm');
  const message = $('#teamMessage'), error = $('#teamError');
  const stamp = at => at ? new Date(at).toLocaleString() : 'Awaiting first scan';
  const money = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  const price = u => u.unpriced && u.unpriced === u.requests ? 'Unpriced' : money(u.usd);
  const link = scope => '#usage?mode=cost&scope=' + encodeURIComponent(scope) + '&overview=1';
  let state, editing, busy = false, lastAlerts = '';

  function trend(usage, cost = false) {
    const values = cost ? usage.spend.map(day => day.usd) : usage.daily;
    const max = Math.max(...values) || 1;
    const metric = cost ? 'estimated cost' : 'tokens';
    return `<div class="ta-bars" role="img" aria-label="Daily ${metric} over the last 30 days">` +
      values.map((n,i) => {
        const day = usage.spend[i];
        const d = new Date();
        d.setDate(d.getDate() - (29-i));
        const details = day.unpriced ? ' · ' + fmt(day.unpriced) + ' unpriced requests' : '';
        const label = d.toLocaleDateString() + ' · ' + price(day) + ' · ' + fmt(usage.daily[i]) + ' tokens' + details;
        return `<i title="${attr(label)}" style="height:${100*n/max}%"></i>`;
      }).join('') + '</div>';
  }

  function forecast(f) {
    const reason = { stale:'Awaiting fresh data', history:'Need 7 days of history', idle:'No recent requests', unpriced:'No priced requests' };
    if (f.unavailable) return `—<small>${reason[f.unavailable]}</small>`;
    return `<strong>${money(f.next30)}</strong><small>${money(f.dailyUSD)}/day</small>` +
      (f.unpriced ? '<small class="ta-warn">Priced requests only</small>' : '');
  }

  function badge(count, reached) {
    const el = $('#budgetCount');
    el.hidden = !count;
    el.textContent = count || '';
    el.classList.toggle('reached', reached);
    el.title = count + (count === 1 ? ' budget alert' : ' budget alerts');
    el.setAttribute('aria-label', el.title);
  }

  function alerts(teams) {
    const active = teams.filter(t => t.forecast.alert);
    const reached = active.some(t => t.forecast.alert === 'reached');
    badge(active.length, reached);
    const panel = $('#budgetAlerts');
    panel.hidden = !active.length;
    panel.classList.toggle('reached', reached);
    if (!active.length) { panel.replaceChildren(); lastAlerts = ''; return; }
    const rows = active.map(t => {
      const { alert, daysToLimit } = t.forecast;
      const label = alert === 'reached' ? 'Budget reached' : alert === 'near' ? t.warningPercent + '% threshold reached' :
        'Projected to reach budget ' + (daysToLimit === 1 ? 'tomorrow' : 'in ' + daysToLimit + ' days');
      const partial = t.usage.unpriced ? ' · priced requests only' : '';
      const stale = t.forecast.unavailable === 'stale' ? ' · stale data' : '';
      return `<li><a href="${link('group:' + t.id)}">${esc(t.name)}</a>
        <b class="${alert}">${label}</b>
        <span>${money(t.usage.usd)} of ${money(t.budget)}${partial}${stale}</span></li>`;
    });
    const html = `<h3>Budget alerts · ${active.length}</h3><ul>${rows.join('')}</ul>`;
    if (html !== lastAlerts) {
      panel.innerHTML = html;
      lastAlerts = html;
    }
  }

  function budget(t) {
    if (!t.budget) return '<span>No budget</span>';
    const u = t.usage;
    if (u.unpriced && u.unpriced === u.requests) return 'Unpriced';
    const level = t.forecast.alert === 'reached' ? 'over' : t.forecast.alert ? 'near' : '';
    const spent = Math.round(u.usd * 100), limit = Math.round(t.budget * 100);
    const pct = Math.floor(100 * spent / limit);
    return `<div class="ta-budget ${level}"><b>${u.unpriced ? '≥ ' : ''}${pct}%</b> of ${money(t.budget)}
      <progress aria-label="Estimated budget used" value="${Math.min(1,spent / limit)}" max="1"></progress>
      <small>Warn at ${t.warningPercent}%</small></div>`;
  }
  function compareLink(t, kind, items) {
    const href = BurnboardCompare.url('usage', items.map(id => kind + ':' + id), 'group:' + t.id, $('#teamMetric').value, '30d') + '&overview=1';
    return items.length > 1 ? `<a href="${attr(href)}">Compare ${kind === 'station' ? 'members' : 'repos'}</a>` : '';
  }
  function row(t) {
    const u = t.usage;
    const stale = state.stations.some(s => t.stations.includes(s.name) && s.stale);
    return `<div class="ta-row">
      <div><a href="${link('group:' + t.id)}">${esc(t.name)} ↗</a>
        <small>${esc(t.stations.join(' + '))} · ${esc(t.repos.join(', '))}</small>
        <small class="ta-compare">${compareLink(t, 'station', t.stations)} ${compareLink(t, 'repo', t.repos)}</small>
        ${stale ? '<small class="ta-warn">Incomplete data</small>' : ''}</div>
      ${trend(u, $('#teamMetric').value === 'cost')}
      <div><small>Tokens</small>${compact.format(u.tokens)}</div>
      <div><small>Est. cost</small>${price(u)}${u.unpriced ? '<small class="ta-warn">' + fmt(u.unpriced) + ' unpriced</small>' : ''}</div>
      <div class="ta-outlook"><small>Next 30 days</small>${forecast(t.forecast)}</div>
      <div><small>Budget</small>${budget(t)}</div>
      <button data-team="${attr(t.id)}" aria-label="Edit ${attr(t.name)}">Edit</button>
    </div>`;
  }
  function renderRows() {
    const multiple = state.teams.length > 1;
    const keys = multiple ? state.teams.slice(0,8).map(t => 'team:' + t.id) : state.stations.map(s => 'station:' + s.name);
    $('#teamsCompare').href = BurnboardCompare.url('usage', keys, 'team', $('#teamMetric').value, '30d') + '&overview=1';
    $('#teamsCompare').textContent = state.teams.length > 8 ? 'Compare first 8 teams →' : multiple ? 'Compare teams →' : 'Compare members →';
    $('#teamMetric').hidden = !state.teams.length;
    $('#teamRows').innerHTML = state.teams.length ?
      '<div class="ta-row ta-labels"><div>Team & scope</div><div>' + ($('#teamMetric').value === 'cost' ? 'Daily spend' : 'Daily tokens') + '</div><div>Tokens</div><div>Est. cost</div><div>Next 30 days</div><div>Budget used</div></div>' + state.teams.map(row).join('') :
      '<div class="ta-empty"><b>No teams yet</b><span>Group workstations and repositories to track spending together.</span><button id="teamFirst">Create first team</button></div>';
  }
  $('#teamMetric').onchange = renderRows;
  function station(s, i) {
    const remaining = state.expires[i] - Date.now();
    const date = new Date(state.expires[i]).toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
    return `<article class="ta-panel">
      <div class="ta-head"><a href="${link(s.name)}">${esc(s.name)} ↗</a>
        <span>${s.name === state.local ? 'This workstation' : 'Peer'}</span>
        <b class="ta-state ${s.stale ? 'ta-warn' : ''}">${!s.scanned ? 'Waiting' : s.stale ? 'Stale' : 'Fresh'}</b></div>
      <dl><dt>Last scan</dt><dd>${stamp(s.scanned)}</dd>
      <dt>${s.name === state.local ? 'Saved locally' : 'Last received'}</dt><dd>${stamp(s.received)}</dd>
      <dt>Certificate</dt><dd class="${remaining < 30 * 86400000 ? 'ta-warn' : ''}">${remaining <= 0 ? 'Expired' : 'Expires'} ${date}</dd></dl>
      ${remaining < 30 * 86400000 ? '<small class="ta-warn">Renew the certificate and update trust on both devices.</small>' : ''}
    </article>`;
  }
  function render(data) {
    state = data;
    const u = data.all, stale = data.stations.filter(s => s.stale).length;
    const connect = data.role === 'connect';
    const health = data.paused ? 'Paused' : data.failed ? 'Sync failed' : !data.ready ? 'Scanning' :
      data.syncing ? 'Syncing…' : stale ? 'Incomplete' : 'Up to date';
    $('#teamSubtitle').textContent = 'Local administration on ' + data.local + ' · Updated ' + new Date().toLocaleTimeString();
    $('#teamBody').hidden = false;
    $('#teamSummary').innerHTML = `<div><small>Combined · 30 days</small><strong>${compact.format(u.tokens)} tokens</strong>
      <a href="${link('team')}">Open Usage →</a></div>
      ${trend(u)}
      <div><small>Estimated cost</small><strong>${price(u)}</strong><small class="${u.unpriced ? 'ta-warn' : ''}">${u.unpriced ? fmt(u.unpriced)+' unpriced requests' : 'All requests priced'}</small></div>
      <div><small>Requests</small><strong>${fmt(u.requests)}</strong><small>Across both providers</small></div>
      <div><small>Fresh workstations</small><strong class="${stale ? 'ta-warn' : ''}">${data.stations.length-stale} / ${data.stations.length}</strong>
        <small>${stale ? 'Totals may be incomplete' : 'Scanned within 3 minutes'}</small></div>`;
    alerts(data.teams);
    renderRows();
    $('#teamSyncState').textContent = health + ' · Mutual TLS';
    $('#teamSyncState').className = stale || data.paused || data.failed ? 'ta-warn' : '';
    $('#teamStations').innerHTML = data.stations.map(station).join('');
    $('#teamPause').hidden = $('#teamSync').hidden = !connect;
    $('#teamPause').textContent = data.paused ? 'Resume sync' : 'Pause sync';
    $('#teamSyncNote').textContent = (data.paused ? 'Only local collection continues. Resume to exchange changes.' :
      data.failed ? (connect ? 'Check peer connectivity and certificate expiry. Retrying every minute.' : 'Listener unavailable. Check the bind address and restart the service.') :
      connect ? 'Changes sync every minute.' : 'The connecting workstation initiates sync every minute.') +
      ' ' + fmt(data.duplicates) + ' duplicate requests excluded across all history. Only Sonde and Burnboard are named. Other repositories are grouped as Other.';
    const verbs = { create:'Created', edit:'Updated', delete:'Deleted', resume:'Resumed sync', pause:'Paused sync' };
    $('#teamHistory').innerHTML = data.history.map(h =>
      `<div><span>${verbs[h.action]} ${esc(h.name)}</span><time>${stamp(h.at)}</time></div>`).join('') || '<p>No changes recorded.</p>';
  }

  async function load(command) {
    if (busy || (!command && dialog.open)) return;
    busy = true;
    const target = dialog.open ? error : message;
    message.textContent = '';
    target.textContent = command ? 'Applying changes…' : '';
    const buttons = [...root.querySelectorAll('button')];
    for (const button of buttons) button.disabled = true;
    try {
      const r = await fetch('/api/pilot/teams', command ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
      } : {});
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Could not load teams.');
      render(data);
      if (dialog.open) dialog.close();
      message.textContent = command?.action === 'sync' ? (data.failed ? 'Sync failed. Check the workstation status below.' : 'Sync completed.') : '';
    } catch (e) {
      target.textContent = e.message || 'Refresh to retry.';
      if (!command && state) message.textContent += ' Showing the last successful refresh.';
    } finally {
      busy = false;
      for (const button of buttons) button.disabled = false;
      $('#teamNew').disabled = !state;
      $('#teamSync').disabled = !state?.ready || state.paused || state.syncing;
      $('#teamPause').disabled = !!state?.syncing;
    }
  }
  function toggleWarning() {
    const disabled = !form.elements.budget.value;
    $('#teamWarning').hidden = disabled;
    form.elements.warningPercent.disabled = disabled;
  }
  form.elements.budget.oninput = toggleWarning;
  function edit(team) {
    if (busy || !state) return;
    editing = team;
    $('#teamTitle').textContent = team ? 'Edit team' : 'New team';
    $('#teamDelete').hidden = !team;
    form.elements.teamName.value = team?.name || '';
    form.elements.budget.value = team?.budget ?? '';
    form.elements.warningPercent.value = team?.warningPercent ?? 80;
    toggleWarning();
    const options = (key, values) => values.map(v => `<label><input type="checkbox" name="${key}" value="${attr(v)}" ${!team || team[key].includes(v) ? 'checked' : ''}>${esc(v)}</label>`).join('');
    $('#teamDevices').innerHTML = options('stations',state.stations.map(s => s.name));
    $('#teamRepos').innerHTML = options('repos',state.repos);
    error.textContent = '';
    dialog.showModal();
  }
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  $('#teamCancel').onclick = () => dialog.close();
  $('#teamNew').onclick = () => edit(null);
  $('#teamRows').onclick = e => {
    if (e.target.id === 'teamFirst') edit(null);
    if (e.target.dataset.team) edit(state.teams.find(t => t.id === e.target.dataset.team));
  };
  form.onsubmit = e => {
    e.preventDefault();
    const data = new FormData(form);
    const team = { name: data.get('teamName').trim(), budget: data.get('budget') ? Number(data.get('budget')) : null,
      warningPercent: Number(data.get('warningPercent') ?? editing?.warningPercent ?? 80),
      stations: data.getAll('stations'), repos: data.getAll('repos') };
    load({ action: editing ? 'edit' : 'create', revision: state.revision, id: editing?.id, team });
  };
  $('#teamDelete').onclick = () => {
    if (confirm('Delete “' + editing.name + '” from this dashboard? All usage records will be kept.'))
      load({ action: 'delete', revision: state.revision, id: editing.id });
  };
  $('#teamPause').onclick = () => {
    if (state.paused || confirm('Pause sync for both workstations? Local collection continues. Resume to catch up.'))
      load({ action: state.paused ? 'resume' : 'pause', revision: state.revision });
  };
  $('#teamRefresh').onclick = () => load();
  $('#teamSync').onclick = () => load({ action:'sync' });
  // Outside Teams only request the badge, never names or budget amounts.
  async function refresh() {
    if (document.hidden || $('#teamsTab').hidden || busy) return;
    if (!root.hidden) return load();
    const previous = state;
    try {
      const response = await fetch('/api/pilot/teams?alerts=1');
      if (!response.ok) return;
      const data = await response.json();
      if (previous === state && root.hidden) badge(data.count, data.reached);
    } catch { /* Keep the last known badge while disconnected. */ }
  }
  ready?.then(refresh);
  document.addEventListener('visibilitychange', refresh);
  setInterval(refresh, 60000);
  return { open: () => load() };
} };
