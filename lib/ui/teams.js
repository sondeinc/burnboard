'use strict';

window.BurnboardTeams = { mount() {
  const root = $('#tab-teams'), dialog = $('#teamEditor'), form = $('#teamForm');
  const message = $('#teamMessage'), error = $('#teamError');
  const stamp = at => at ? new Date(at).toLocaleString() : 'Awaiting first scan';
  const money = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  const price = u => u.unpriced && u.unpriced === u.requests ? 'Unpriced' : money(u.usd);
  const link = scope => '#usage?mode=cost&scope=' + encodeURIComponent(scope) + '&overview=1';
  let state, editing, busy = false;

  function trend(values) {
    const max = Math.max(...values, 1);
    return '<div class="ta-bars" role="img" aria-label="Daily tokens over the last 30 days">' +
      values.map((n,i) => {
        const d = new Date();
        d.setDate(d.getDate() - (29-i));
        return `<i title="${d.toLocaleDateString()} · ${fmt(n)} tokens" style="height:${100*n/max}%"></i>`;
      }).join('') + '</div>';
  }
  function budget(t) {
    if (!t.budget) return '<span>No budget</span>';
    const u = t.usage;
    if (u.unpriced && u.unpriced === u.requests) return 'Unknown';
    const ratio = u.usd / t.budget;
    const level = ratio >= 1 ? 'over' : ratio >= .8 ? 'near' : '';
    const alert = ratio >= 1 ? 'Budget reached' : ratio >= .8 ? 'Near budget' : '';
    return `<div class="ta-budget ${level}"><b>${u.unpriced ? '≥ ' : ''}${Math.floor(ratio*100)}%</b> of ${money(t.budget)}
      <progress aria-label="Estimated budget used" value="${Math.min(1,ratio)}" max="1"></progress>
      ${alert ? `<b>${alert}</b>` : ''}</div>`;
  }
  function row(t) {
    const u = t.usage;
    const stale = state.stations.some(s => t.stations.includes(s.name) && s.stale);
    return `<div class="ta-row">
      <div><a href="${link('group:' + t.id)}">${esc(t.name)} ↗</a>
        <small>${esc(t.stations.join(' + '))} · ${esc(t.repos.join(', '))}</small>
        ${stale ? '<small class="ta-warn">Incomplete data</small>' : ''}</div>
      ${trend(u.daily)}
      <div><small>Tokens</small>${compact.format(u.tokens)}</div>
      <div><small>Est. cost</small>${price(u)}${u.unpriced ? '<small class="ta-warn">' + fmt(u.unpriced) + ' unpriced</small>' : ''}</div>
      <div><small>Budget</small>${budget(t)}</div>
      <button data-team="${attr(t.id)}" aria-label="Edit ${attr(t.name)}">Edit</button>
    </div>`;
  }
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
      ${trend(u.daily)}
      <div><small>Estimated cost</small><strong>${price(u)}</strong><small class="${u.unpriced ? 'ta-warn' : ''}">${u.unpriced ? fmt(u.unpriced)+' unpriced requests' : 'All requests priced'}</small></div>
      <div><small>Requests</small><strong>${fmt(u.requests)}</strong><small>Across both providers</small></div>
      <div><small>Fresh workstations</small><strong class="${stale ? 'ta-warn' : ''}">${data.stations.length-stale} / ${data.stations.length}</strong>
        <small>${stale ? 'Totals may be incomplete' : 'Scanned within 3 minutes'}</small></div>`;
    $('#teamRows').innerHTML = data.teams.length ?
      '<div class="ta-row ta-labels"><div>Team & scope</div><div>Daily tokens</div><div>Tokens</div><div>Est. cost</div><div>Budget used</div></div>' + data.teams.map(row).join('') :
      '<div class="ta-empty"><b>No teams yet</b><span>Group workstations and repositories to track spending together.</span><button id="teamFirst">Create first team</button></div>';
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
  function edit(team) {
    if (busy || !state) return;
    editing = team;
    $('#teamTitle').textContent = team ? 'Edit team' : 'New team';
    $('#teamDelete').hidden = !team;
    form.elements.teamName.value = team?.name || '';
    form.elements.budget.value = team?.budget ?? '';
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
  setInterval(() => { if (!root.hidden && !document.hidden) load(); }, 60000);
  return { open: () => load() };
} };
