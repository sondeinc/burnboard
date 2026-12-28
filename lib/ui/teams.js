'use strict';

window.BurnboardTeams = { mount(ready) {
  const root = $('#tab-teams'), dialog = $('#teamEditor'), form = $('#teamForm');
  const message = $('#teamMessage'), error = $('#teamError');
  const stamp = at => at ? new Date(at).toLocaleString() : 'Awaiting first scan';
  const money = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  const price = u => u.unpriced && u.unpriced === u.requests ? 'Unpriced' : money(u.usd);
  const link = scope => '#usage?mode=cost&scope=' + encodeURIComponent(scope) + '&overview=1';
  const usageLink = $('#teamUsageLink');
  usageLink.href = link('team');
  let state, editing, busy = false, lastAlerts = '';

  const canAdmin = () => !state.hub || state.role === 'admin';
  const enrollment = $('#hubEnrollment'), inviteForm = $('#hubForm');
  const ticket = $('#hubTicket textarea');
  const roles = ['member','manager','admin'];
  let today;
  function trend(usage, cost = false) {
    const values = cost ? usage.spend.map(day => day.usd) : usage.daily;
    const max = Math.max(...values) || 1;
    const metric = cost ? 'estimated cost' : 'tokens';
    return `<div class="ta-bars" role="img" aria-label="Daily ${metric} over the last 30 days">` +
      values.map((n,i) => {
        const day = usage.spend[i];
        const d = new Date(today);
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
    const href = BurnboardCompare.url('usage', items.slice(0,8).map(id => kind + ':' + id), 'group:' + t.id, $('#teamMetric').value, '30d') + '&overview=1';
    return items.length > 1 ? `<a href="${attr(href)}">Compare ${items.length > 8 ? 'first 8 ' : ''}${kind === 'station' ? 'members' : 'repos'}</a>` : '';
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
      ${canAdmin() || state.role === 'manager' ? `<button data-team="${attr(t.id)}" aria-label="Edit ${attr(t.name)}">${canAdmin() ? 'Edit' : 'Budget'}</button>` : ''}
    </div>`;
  }
  function renderRows() {
    const multiple = state.teams.length > 1;
    const keys = multiple ? state.teams.slice(0,8).map(t => 'team:' + t.id) : state.stations.slice(0,8).map(s => 'station:' + s.name);
    $('#teamsCompare').hidden = !keys.length;
    $('#teamsCompare').href = BurnboardCompare.url('usage', keys, 'team', $('#teamMetric').value, '30d') + '&overview=1';
    $('#teamsCompare').textContent = state.teams.length > 8 ? 'Compare first 8 teams →' : multiple ? 'Compare teams →' : state.stations.length > 8 ? 'Compare first 8 members →' : 'Compare members →';
    $('#teamMetric').hidden = !state.teams.length;
    $('#teamRows').innerHTML = state.teams.length ?
      '<div class="ta-row ta-labels"><div>Team & scope</div><div>' + ($('#teamMetric').value === 'cost' ? 'Daily spend' : 'Daily tokens') + '</div><div>Tokens</div><div>Est. cost</div><div>Next 30 days</div><div>Budget used</div></div>' + state.teams.map(row).join('') :
      !canAdmin() ? '<div class="ta-empty"><b>No assigned teams</b> Ask a hub administrator to add your workstation to a team.</div>' :
      '<div class="ta-empty"><b>No teams yet</b><span>Group workstations and repositories to track spending together.</span><button id="teamFirst">Create first team</button></div>';
  }
  $('#teamMetric').onchange = renderRows;
  function station(s, i) {
    const expires = state.hub ? s.expires : state.expires[i];
    const remaining = expires - Date.now();
    const manage = state.hub && canAdmin() && s.name !== state.local && !s.revoked;
    const controls = manage ? `<div class="ta-actions"><select data-device="${attr(s.name)}" aria-label="Role of ${attr(s.name)}">
      ${roles.map(role => `<option ${role === s.role ? 'selected' : ''}>${role}</option>`).join('')}
      </select><button data-revoke="${attr(s.name)}">Revoke</button></div>` : '';
    const device = state.hub ? (s.revoked ? 'Former spoke' : s.route === 'host' ? 'Hub + spoke' : 'Spoke') : 'Peer';
    const label = s.name === state.local ? (state.hub ? device + ' · This workstation' : 'This workstation') : device;
    const renew = state.hub ? 'Revoke and re-enroll this workstation to renew.' : 'Renew the certificate and update trust on both devices.';
    const date = new Date(expires).toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
    return `<article class="ta-panel">
      <div class="ta-head"><a href="${link(s.name)}">${esc(s.name)} ↗</a>
        <span>${label}</span>
        <b class="ta-state ${s.stale ? 'ta-warn' : ''}">${s.revoked ? 'Revoked' : !s.scanned ? 'Waiting' : s.stale ? 'Stale' : 'Fresh'}</b></div>
      ${state.hub && !s.revoked ? window.BurnboardWorkstation.shared(s.utilization, state.now) : ''}
      <dl><dt>Last scan</dt><dd>${stamp(s.scanned)}</dd>
      <dt>${!state.hub && s.name === state.local ? 'Saved locally' : 'Last received'}</dt><dd>${stamp(s.received)}</dd>
      <dt>Certificate</dt><dd class="${remaining < 30 * 86400000 ? 'ta-warn' : ''}">${remaining <= 0 ? 'Expired' : 'Expires'} ${date}</dd></dl>
      ${remaining < 30 * 86400000 && !s.revoked ? '<small class="ta-warn">' + renew + '</small>' : ''}${controls}
    </article>`;
  }
  function render(data) {
    state = data;
    window.BurnboardGuide.network(data);
    today = new Date(data.now || Date.now());
    if (data.timeZone) {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone:data.timeZone }).formatToParts(today);
      const part = type => Number(parts.find(p => p.type === type).value);
      today.setFullYear(part('year'), part('month') - 1, part('day'));
    }
    const u = data.all, stale = data.stations.filter(s => s.stale).length;
    const connect = data.role === 'connect';
    const health = data.paused ? 'Paused' : data.failed ? 'Sync failed' : !data.ready ? 'Scanning' :
      data.syncing ? 'Syncing…' : stale ? 'Incomplete' : 'Up to date';
    $('#hubInvite').hidden = !data.hub || !canAdmin();
    $('#teamNew').hidden = !canAdmin();
    $('#hubPending').hidden = !data.invitations?.length;
    $('#hubPending').innerHTML = (data.invitations || []).map(inv => `<div class="ta-head ta-panel">
      <b>${esc(inv.name)}</b><span>Invited · ${esc(inv.role)} · Expires ${stamp(inv.expires)}</span>
      <button data-cancel="${attr(inv.name)}">Cancel invitation</button></div>`).join('');
    $('#teamHistory').parentElement.hidden = !canAdmin();
    $('#teamHistory').previousElementSibling.textContent = data.hub ? 'Recent hub changes' : 'Recent changes on this workstation';
    const connection = data.viaTunnel ? 'WAN · Cloudflare Tunnel' : 'Shared hub';
    const scope = data.hub ? [connection, data.timeZone, data.role, data.local] : ['LAN · Peer to peer', data.local];
    $('#teamSubtitle').textContent = scope.join(' · ') + ' · Updated ' + new Date().toLocaleTimeString();
    $('#teamBody').hidden = false;
    usageLink.hidden = $('#teamSummary').hidden = data.hub && !data.stations.length;
    $('#teamSummary').innerHTML = `<div><small>Combined · 30 days</small><strong>${compact.format(u.tokens)} tokens</strong></div>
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
    // Expire the visible sample even when a dialog delays the next refresh.
    for (const row of $('#teamStations').querySelectorAll('.ws-shared'))
      setTimeout(() => row.remove(), Number(row.dataset.ttl));
    $('#teamPause').hidden = !connect;
    $('#teamSync').hidden = !connect && !data.hub;
    $('#teamPause').textContent = data.paused ? 'Resume sync' : 'Pause sync';
    $('#teamSyncNote').textContent = (data.hub ? (data.failed ? 'Upload failed. Retrying every minute.' :
      'Workstations upload once a minute. Reports include only the teams you can access.') : data.paused ? 'Only local collection continues. Resume to exchange changes.' :
      data.failed ? (connect ? 'Check peer connectivity and certificate expiry. Retrying every minute.' : 'Listener unavailable. Check the bind address and restart the service.') :
      connect ? 'Changes sync every minute.' : 'The connecting workstation initiates sync every minute.') +
      ' ' + fmt(data.duplicates) + ' duplicate requests excluded across all history. Only Sonde and Burnboard are named. Other repositories are grouped as Other.';
    const verbs = { invite:'Invited', cancel:'Cancelled invitation for', enroll:'Enrolled', role:'Changed role for', revoke:'Revoked', create:'Created', edit:'Updated', delete:'Deleted', resume:'Resumed sync', pause:'Paused sync' };
    $('#teamHistory').innerHTML = data.history.map(h =>
      `<div><span>${verbs[h.action]} ${esc(h.name)}${h.actor ? ' · ' + esc(h.actor) : ''}</span><time>${stamp(h.at)}</time></div>`).join('') || '<p>No changes recorded.</p>';
  }

  const setup = ready?.then(info => {
    if (info) window.BurnboardGuide.mount(info);
    if (info?.operator) window.BurnboardSharing.mount(info);
    return info;
  });
  async function load(command) {
    if ((await setup)?.enabled === false || $('#cfWizard').open) return;
    if (busy || (!command && (dialog.open || enrollment.open))) return;
    busy = true;
    const target = enrollment.open ? $('#hubError') : dialog.open ? error : message;
    message.textContent = '';
    target.textContent = command ? 'Applying changes…' : '';
    const buttons = [...root.querySelectorAll('button')].filter(b => !b.closest('#membership, #joinSpoke, .wan-join'));
    for (const button of buttons) button.disabled = true;
    try {
      const r = await fetch('/api/pilot/teams', command ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
      } : {});
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Could not load teams.');
      if (data.invitation) {
        inviteForm.hidden = true;
        $('#hubTicket').hidden = false;
        const targetHub = JSON.parse(atob(data.invitation.slice(4).replaceAll('-', '+').replaceAll('_','/')));
        $('#hubInviteRoute').textContent = targetHub.tunnel ? 'Internet · ' + targetHub.tunnel
          : targetHub.host.startsWith('127.') ? 'This computer only. For remote access, verify Cloudflare Tunnel and create a new invitation.'
            : 'Private network only · ' + targetHub.host;
        ticket.value = data.invitation;
        ticket.select();
        target.textContent = '';
        return;
      }
      render(data);
      if (dialog.open) dialog.close();
      message.textContent = command?.action === 'sync' ? (data.failed ? 'Sync failed. Check the workstation status below.' : 'Sync completed.') : '';
    } catch (e) {
      target.textContent = e.message || 'Refresh to retry.';
      if (!command && state?.hub) {
        usageLink.hidden = $('#teamBody').hidden = $('#teamNew').hidden = true;
        $('#teamSubtitle').textContent = 'Hub unavailable or access denied.';
        for (const id of ['#teamStations','#teamHistory','#teamSummary','#teamRows','#budgetAlerts','#hubPending']) $(id).replaceChildren();
        lastAlerts = '';
        window.BurnboardGuide.network(null);
        state = null;
        badge(0, false);
      } else if (!command && state) message.textContent += ' Showing the last successful refresh.';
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
    const limited = !canAdmin();
    form.querySelector('.ta-note').textContent = state.hub
      ? limited ? 'Budget changes apply to everyone on this team.' : 'Selected workstations can view this team’s usage for the selected repositories. Changes apply to all history.'
      : 'Choose which shared records count toward this team. These settings stay on this workstation and do not change sharing or access.';
    form.elements.teamName.readOnly = limited;
    for (const field of form.querySelectorAll('fieldset')) field.disabled = limited;
    $('#teamTitle').textContent = limited ? 'Edit team budget' : team ? 'Edit team' : 'New team';
    $('#teamDelete').hidden = limited || !team;
    form.elements.teamName.value = team?.name || '';
    form.elements.budget.value = team?.budget ?? '';
    form.elements.warningPercent.value = team?.warningPercent ?? 80;
    toggleWarning();
    const options = (key, values) => values.map(v => `<label><input type="checkbox" name="${key}" value="${attr(v)}" ${(team ? team[key].includes(v) : !state.hub) ? 'checked' : ''}>${esc(v)}</label>`).join('');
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
    if (canAdmin() && (!team.stations.length || !team.repos.length)) {
      error.textContent = 'Choose at least one workstation and one repository.';
      return;
    }
    if (!canAdmin()) return load({ action:'budget', revision:state.revision, id:editing.id,
      budget:team.budget, warningPercent:team.warningPercent });
    load({ action: editing ? 'edit' : 'create', revision: state.revision, id: editing?.id, team });
  };
  $('#teamDelete').onclick = () => {
    if (confirm('Delete “' + editing.name + '” from ' + (state.hub ? 'the shared hub' : 'this dashboard') + '? All usage records will be kept.'))
      load({ action: 'delete', revision: state.revision, id: editing.id });
  };
  $('#teamPause').onclick = () => {
    if (state.paused || confirm('Pause sync for both workstations? Local collection continues. Resume to catch up.'))
      load({ action: state.paused ? 'resume' : 'pause', revision: state.revision });
  };
  const alias = inviteForm.elements.station;
  function formatAlias(value) {
    return value.toLowerCase().trimStart().replace(/[\s-]+/g, part => /\s/.test(part) ? '-' : part);
  }
  alias.oninput = event => {
    if (event.isComposing) return;
    const raw = alias.value;
    const formatted = formatAlias(event.inputType === 'insertFromPaste' ? raw.trim() : raw);
    if (formatted !== raw) {
      const caret = formatAlias(raw.slice(0,alias.selectionStart)).length;
      alias.value = formatted;
      alias.setSelectionRange(caret,caret);
    }
    const message = formatted === 'team' ? '“team” is reserved. Choose a different alias.'
      : formatted.length > 40 ? 'Shorten this alias to 40 characters or fewer.'
      : formatted.startsWith('-') ? 'Start the alias with a letter or digit.'
      : /[^a-z0-9-]/.test(formatted) ? 'Use only lowercase letters, digits and hyphens.' : '';
    alias.setCustomValidity(message);
    $('#aliasFeedback').textContent = message;
  };
  let inviteHostname;
  function invite(hostname) {
    inviteHostname = hostname;
    $('#inviteDestination').hidden = !hostname;
    $('#inviteDestination').textContent = hostname
      ? 'WAN · ' + hostname + ' · On the invited workstation, open Teams → Join WAN with code and paste the invitation.' : '';
    inviteForm.reset();
    alias.setCustomValidity('');
    $('#aliasFeedback').textContent = '';
    inviteForm.hidden = false;
    $('#hubTicket').hidden = true;
    $('#hubCopy').textContent = 'Copy invitation';
    $('#hubError').textContent = '';
    enrollment.showModal();
  }
  $('#hubInvite').onclick = () => invite(state?.wanHostname);
  $('#inviteWan').onclick = () => invite($('#wanAccess').dataset.hostname);
  inviteForm.onsubmit = e => {
    e.preventDefault();
    const name = inviteForm.elements.station.value, role = inviteForm.elements.access.value;
    if (role === 'admin' && !confirm('Allow ' + name + ' to manage all teams and workstations?')) return;
    load({ action:'invite', name, role, wanHostname:inviteHostname });
  };
  enrollment.oncancel = e => { if (busy) e.preventDefault(); };
  enrollment.onclose = () => { ticket.value = ''; load(); };
  $('#hubDone').onclick = $('#hubCancel').onclick = () => enrollment.close();
  $('#hubCopy').onclick = async () => {
    ticket.select();
    try { await navigator.clipboard.writeText(ticket.value); $('#hubCopy').textContent = 'Copied'; }
    catch { $('#hubCopy').textContent = 'Select and copy manually'; }
  };
  $('#hubPending').onclick = e => {
    if (e.target.dataset.cancel) load({ action:'cancel', name:e.target.dataset.cancel });
  };
  $('#teamStations').onclick = e => {
    const name = e.target.dataset.revoke;
    if (name && confirm('Revoke ' + name + ' immediately? Existing usage and membership will be retained.'))
      load({ action:'revoke', name });
  };
  $('#teamStations').onchange = async e => {
    const name = e.target.dataset.device, role = e.target.value;
    if (!name) return;
    e.target.value = state.stations.find(s => s.name === name).role;
    if (confirm('Change ' + name + ' to ' + role + '?')) await load({ action:'role', name, role });
  };
  $('#teamRefresh').onclick = () => load();
  $('#teamSync').onclick = () => load({ action:'sync' });
  // Outside Teams only request the badge, never names or budget amounts.
  async function refresh() {
    if (document.hidden || $('#teamsTab').hidden || busy || (await setup)?.enabled === false) return;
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
