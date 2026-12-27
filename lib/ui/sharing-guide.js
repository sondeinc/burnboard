'use strict';

window.BurnboardGuide = (() => {
  const tips = {
    lan: ['What is a spoke?', 'Each workstation is a spoke. It sends usage to one hub on your private network. The hub decides which reports it can read. The workstations do not need to connect to each other.'],
    pair: ['When to pair', 'Choose pairing for two computers under one owner. Either dashboard can read both histories. Creating a team here only filters reports.'],
    wan: ['What does Cloudflare do?', 'Each workstation connects to the public hostname. Cloudflare forwards encrypted connections through the tunnel to the hub. The hub stores usage, checks device identities and controls access to reports.'],
    privacy: ['What leaves this machine?', 'The first sync includes available history. Shared records contain timestamps, opaque IDs, model, effort, token counts and instruction estimates. Only Sonde and Burnboard are named. Other repositories are grouped as Other.'],
    join: ['Before you join', 'Use a code from a trusted administrator. Check the destination before sharing. Codes expire after 2 hours and can be used once.'],
    connector: ['Where does it run?', 'Cloudflared runs on the hub computer and connects out to Cloudflare. Keep this computer awake. If Burnboard is stopped, remote reports and uploads wait until it returns.'],
    method: ['Choose a setup method', 'Let Burnboard create the tunnel and DNS record with a temporary API token, or create the tunnel yourself in Cloudflare and connect it with its tunnel token. Use only a tunnel you control.'],
    token: ['API token', 'Create a temporary, scoped API token. Search for cloudflared to find the connector. Skip Argo Tunnel (Legacy). DNS Edit applies to every record in the selected domain, so limit the token to that domain and revoke it after setup.'],
    attach: ['Tunnel token', 'In Cloudflare, open Networking → Tunnels, select your tunnel and go to Overview → Tunnel token → Copy. Use only a tunnel you control. Its administrator can change which local services it reaches.'],
    test: ['What does the test check?', 'Burnboard looks up the public hostname and verifies this hub’s certificate through the tunnel. It retries temporary DNS failures up to three times. A new DNS record may take longer to appear.'],
    access: ['Which route will teammates use?', 'Verified tunnels issue Internet invitations. While paused, new invitations use the direct hub address. A loopback address only works on the hub itself. Existing invitations keep their original route.'],
    role: ['Choose the least access needed', 'Members read assigned team reports. Managers can also change their budgets. Admins can see all usage and manage every device. Each device represents one trusted user.'],
    repos: ['Repository visibility', 'On a hub, every selected workstation can see team reports for the selected repositories, including history. In LAN pairing, these selections only filter usage.'],
    sync: ['Understanding freshness', 'Workstations sync about once a minute. A scan or receipt older than three minutes is stale. Check that Burnboard is running and connected before relying on totals.'],
  };

  function positionTip(button, tip) {
    const rect = button.getBoundingClientRect();
    const x = Math.min(window.innerWidth - tip.offsetWidth - 12, Math.max(12, rect.left - 18));
    const y = rect.bottom + 10 + tip.offsetHeight <= window.innerHeight - 10
      ? rect.bottom + 10 : Math.max(10, rect.top - tip.offsetHeight - 10);
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }

  function help(button) {
    button.type = 'button';
    button.textContent = 'i';
    const tip = document.createElement('aside');
    tip.className = 'share-tip';
    tip.popover = 'auto';
    tip.id = 'help-' + button.dataset.tip;
    tip.setAttribute('role','note');
    tip.innerHTML = '<b></b><p></p>';
    button.setAttribute('aria-controls',tip.id);
    button.setAttribute('aria-label','Help · ' + tips[button.dataset.tip][0]);
    button.setAttribute('aria-expanded','false');
    (button.closest('dialog') || $('#tab-teams')).append(tip);
    const position = () => positionTip(button,tip);
    tip.ontoggle = e => {
      const visible = e.newState === 'open';
      button.setAttribute('aria-expanded',String(visible));
      if (visible) {
        window.addEventListener('scroll',position,true);
        window.addEventListener('resize',position);
      } else {
        window.removeEventListener('scroll',position,true);
        window.removeEventListener('resize',position);
      }
    };
    button.popoverTargetElement = tip;
    button.onclick = () => {
      const [title, body] = tips[button.dataset.tokenKind === 'attach' ? 'attach' : button.dataset.tip];
      tip.firstChild.textContent = title;
      tip.lastChild.textContent = body;
    };
    tip.addEventListener('toggle', e => { if (e.newState === 'open') position(); });
  }

  const computer = '<rect x="-20" y="-16" width="40" height="26" rx="4"/><path d="M0 10v6m-10 0h20"/>';
  const hub = '<rect x="-22" y="-20" width="44" height="17" rx="4"/><rect x="-22" y="3" width="44" height="17" rx="4"/><path d="M-14 -12h4m-4 24h4M1 -12h12M1 12h12"/>';
  const cloud = '<path d="M-17 12a11 11 0 0 1-1-22a18 18 0 0 1 34-1a12 12 0 1 1 3 23Z"/>';

  function wanAccess(data) {
    const row = $('#wanAccess'), action = $('#wanAction');
    const host = data?.localRoute === 'host';
    const invite = host && data.role === 'admin';
    const available = data?.wanHostname && !data.viaTunnel && (invite || data.localRoute === 'lan');
    if (data?.localRoute === 'lan') {
      $('[data-plan="hostSteps"]').hidden = !!available;
      $('#sharingCurrent').textContent = available
        ? 'This workstation currently uses LAN. Choose Switch to WAN to use ' + data.wanHostname + ' instead.'
        : 'This workstation connects directly to a private team hub.';
    }
    row.hidden = action.hidden = !available;
    $('#inviteWan').hidden = !available || !invite;
    $('#switchWan').hidden = !available || invite;
    if (!available) return;
    row.dataset.hostname = data.wanHostname;
    $('#wanTitle').textContent = (invite ? 'WAN ready · ' : 'WAN available · ') + data.wanHostname;
    $('#wanInstructions').textContent = invite
      ? 'This hub stays connected locally. Invite a new workstation here. On an existing LAN workstation, open Teams → Switch to WAN.'
      : 'This workstation uses LAN. Switch to Cloudflare with your existing team and history. You can switch back to LAN.';
    action.textContent = invite ? 'Invite via WAN' : 'Switch to WAN';
    action.onclick = () => $(invite ? '#inviteWan' : '#switchWan').click();
  }

  function network(data) {
    wanAccess(data);
    // Administrators can see teams this workstation does not belong to.
    const assigned = data?.viaTunnel ? data.teams?.filter(t => t.stations.includes(data.local)) : null;
    const names = assigned?.map(t => t.name) || [];
    if (names.length > 3) names.splice(2, names.length - 2, (names.length - 2) + ' other teams');
    $('#wanJoinTeams').textContent = names.length ? ' to ' + new Intl.ListFormat('en').format(names) : '';
    const figure = $('#sharingNetwork');
    figure.hidden = !data?.hub;
    if (figure.hidden) { figure.replaceChildren(); return; }

    // Only use visible, enrolled devices. An unassigned member can still see
    // their own connection, even when they cannot read any workstation reports.
    const spokes = data.stations.filter(s => !s.revoked);
    if (!spokes.some(s => s.name === data.local)) spokes.push({ name:data.local, route:data.localRoute });
    const hosts = spokes.filter(s => s.route === 'host');
    const name = data.hubName || (hosts.length === 1 && hosts[0].name);
    const icon = shape => `<svg viewBox="-32 -32 64 64" aria-hidden="true">${shape}</svg>`;
    const local = '<span class="net-here">This workstation</span>';
    const hubNode = `<div class="net-node net-hub">${icon(hub)}
      <div><b>Hub</b><strong>${esc(name || (data.viaTunnel ? 'Team hub' : data.hubEndpoint))}</strong>
      ${name && !data.viaTunnel ? '<small>' + esc(data.hubEndpoint) + '</small>' : ''}
      ${hosts.some(s => s.name === data.local) ? local : ''}</div></div>`;
    function spoke(s) {
      const status = s.stale == null ? '' : !s.scanned ? 'Waiting' : s.stale ? 'Stale' : 'Fresh';
      const route = s.route === 'host' ? 'On hub machine' : s.route === 'lan' ? 'LAN' :
        s.route === 'tunnel' ? '' : 'Route pending';
      return `<li><div class="net-node">${icon(computer)}
        <div><b>Spoke</b><strong>${esc(s.name)}</strong>
          ${s.name === data.local ? local : ''}</div>
        <div class="net-meta"><span class="${s.stale ? 'ta-warn' : 'ta-state'}">${status}</span>
          <small>${route}</small></div></div></li>`;
    }
    const remote = [], direct = [];
    for (const s of spokes) {
      const viaTunnel = s.name === data.local ? data.viaTunnel : s.route === 'tunnel';
      (viaTunnel ? remote : direct).push(s);
    }
    const tunnel = remote.length ? `<li class="net-relay">
      <div class="net-node">${icon(cloud)}<div><b>Cloudflare Tunnel</b>
        ${data.viaTunnel || data.wanHostname ? '<small>' + esc(data.viaTunnel ? data.hubEndpoint : data.wanHostname) + '</small>' : ''}</div></div>
      <ul>${remote.map(spoke).join('')}</ul></li>` : '';
    figure.innerHTML = `<div class="net-tree">${hubNode}<ul>${direct.map(spoke).join('')}${tunnel}</ul></div>
      <figcaption>Spokes send usage to the hub and receive shared reports.${hosts.length ? ' The hub machine also contributes its own usage as a spoke.' : ''}
      ${data.role !== 'admin' ? 'Only workstations visible to you are shown.' : ''}</figcaption>`;
  }

  // Each spoke connects to the private hub or to the Cloudflare edge.
  // The tunnel is a separate link between Cloudflare and the WAN hub.
  function map(element) {
    const kind = element.dataset.map;
    const lan = kind === 'lan' || kind === 'direct';
    const joining = kind === 'direct' || kind === 'join';
    const description = lan
      ? 'Four workstations send usage to one private LAN hub and receive reports directly from it.'
      : 'Four workstations connect to Cloudflare. One tunnel links Cloudflare to the team hub for usage and reports.';
    const node = (x, y, icon, title, labelY) =>
      `<g transform="translate(${x} ${y})">${icon}<text y="${labelY}">${title}</text></g>`;
    const spokes = [
      node(56, 35, computer, joining ? 'You' : 'Spoke A', 36),
      node(344, 35, computer, 'Spoke B', 36),
      node(56, 150, computer, 'Spoke C', 36),
      node(344, 150, computer, 'Spoke D', 36),
    ];
    const center = lan
      ? node(200, 89, hub, 'Private hub', 45)
      : node(200, 56, cloud, 'Cloudflare', -32) +
        '<path d="M200 79v47m-5-40 5-7 5 7m-10 33 5 7 5-7"/><text x="235" y="118">Tunnel</text>' +
        node(200, 150, hub, kind === 'operator' ? 'This hub' : 'Team hub', 40);
    const links = lan ? 'M87 35L165 78M87 150L165 100' : 'M87 35L160 50M87 150L166 72';
    element.innerHTML = `<svg viewBox="0 0 400 206" role="img" aria-label="${description}">
      <path d="${links}"/><path transform="translate(400 0) scale(-1 1)" d="${links}"/>
      ${spokes.join('')}${center}
    </svg>`;
  }

  function tunnel(data) {
    const badge = $('#wanOption .share-eyebrow span');
    badge.hidden = !data.hostname;
    badge.textContent = !data.enabled ? 'Paused' :
      data.issue || data.checked?.ok === false ? 'Check route' : data.verified ? 'Configured' : 'Verify route';
    const ready = data.enabled && data.verified && data.running && !data.issue;
    $('[data-plan="hostSteps"]').textContent = data.hostname ? 'Manage Cloudflare Tunnel' : 'Configure Cloudflare Tunnel';
    $('#sharingCurrent').textContent = ready
      ? 'This hub accepts LAN and WAN connections. New invitations use ' + data.hostname + '. Existing workstations keep their current route.'
      : data.hostname
      ? (data.enabled ? 'Check the tunnel for ' : 'Tunnel paused for ') + data.hostname + '. Open Cloudflare Tunnel to restore WAN access.'
      : 'This computer hosts the hub. Set up Cloudflare Tunnel before inviting remote workstations.';
  }

  function mount(info) {
    const guide = $('#sharingGuide'), toggle = $('#sharingOptions');
    const local = !info.enabled;
    guide.hidden = !local;
    toggle.hidden = local;
    if (info.hub) {
      $('#lanJoin').hidden = true;
      if (info.operator) $('#joinWan').hidden = $('#wanJoin').hidden = true;
      $('#sharingTitle').textContent = 'Your sharing setup';
      $('#sharingExamples').hidden = false;
    }
    if (local) {
      $('#teamNew').hidden = $('#teamRefresh').hidden = true;
      $('#teamSubtitle').textContent = 'Local only · Sharing is off';
      $('#sharingCurrent').textContent = 'Compare the options below. Viewing setup instructions keeps your data on this computer.';
    } else {
      const card = !info.hub ? $('#pairOption') : info.viaTunnel ? $('#wanOption') : $('#lanOption');
      card.classList.add('share-current');
      card.querySelector('.share-eyebrow span').hidden = false;
      $('#sharingCurrent').textContent = !info.hub
        ? 'You are using LAN pairing. Both machines keep a copy of the shared usage. Turn off sharing above to change modes.'
        : info.viaTunnel ? 'This workstation connects through Cloudflare. Your administrator manages the tunnel.'
          : 'This workstation connects directly to a private team hub. No tunnel is needed on the private network.';
    }
    const wan = $('[data-plan="hostSteps"]');
    if (info.operator) {
      wan.textContent = 'Configure Cloudflare Tunnel';
      wan.setAttribute('aria-haspopup','dialog');
      wan.setAttribute('aria-controls','cfWizard');
      wan.removeAttribute('aria-expanded');
    } else if (info.hub) {
      wan.hidden = !!info.viaTunnel;
      wan.textContent = 'WAN setup instructions';
      $('#hostIntro').textContent = 'Open Teams on the hub computer using its local administrator dashboard. Remote workstations cannot manage the tunnel. Keep your existing LAN connection.';
    }
    document.querySelectorAll('[data-tip]').forEach(help);
    document.querySelectorAll('[data-map]').forEach(map);
    toggle.onclick = () => {
      guide.hidden = !guide.hidden;
      toggle.setAttribute('aria-expanded', String(!guide.hidden));
      toggle.textContent = guide.hidden ? 'Sharing setup' : 'Hide setup';
      if (!guide.hidden) $('#sharingTitle').focus({preventScroll:true});
    };
    guide.onclick = e => {
      const id = e.target.dataset.plan;
      if (!id) return;
      if (id === 'hostSteps' && info.operator) return $('#cfOpen').click();
      if (id === 'joinSteps' && info.join) {
        $('#shareSpoke').click();
        return;
      }
      const section = document.getElementById(id);
      const show = section.hidden;
      for (const other of guide.querySelectorAll('.share-steps')) other.hidden = true;
      for (const action of guide.querySelectorAll('[data-plan][aria-expanded]'))
        action.setAttribute('aria-expanded',String(show && action.dataset.plan === id));
      section.hidden = !show;
      if (show) {
        section.focus({preventScroll:true});
        section.scrollIntoView({block:'nearest'});
      }
    };
  }
  function joinMap(direct) {
    const element = $('#joinSpoke [data-map]');
    const kind = direct ? 'direct' : 'join';
    if (element.dataset.map === kind) return;
    element.dataset.map = kind;
    map(element);
  }
  return { mount, tunnel, joinMap, network, positionTip };
})();
