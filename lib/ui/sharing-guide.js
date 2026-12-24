'use strict';

window.BurnboardGuide = (() => {
  const tips = {
    pair: ['When to pair', 'Choose LAN for two computers under one owner. Either dashboard can read both histories. Creating a team here only filters reports.'],
    wan: ['When to use a hub', 'Choose WAN for remote access or different levels of permission. Only the hub owner sets up Cloudflare. A hub can also run privately without Internet access.'],
    privacy: ['What leaves this machine?', 'The first sync includes available history. Shared records contain timestamps, opaque IDs, model, effort, token counts and instruction estimates. Only Sonde and Burnboard are named. Other repositories are grouped as Other.'],
    join: ['Before you join', 'Use a code from a trusted administrator. Check the destination before sharing. Codes expire after 15 minutes and can be used once.'],
    connector: ['Where does it run?', 'Cloudflared runs on the hub computer and connects out to Cloudflare. Keep this computer awake. If Burnboard is stopped, remote reports and uploads wait until it returns.'],
    method: ['Choose a setup method', 'Create a new tunnel for the simplest setup. Use an existing tunnel only if you control it and have configured its route in Cloudflare. Never point it at your dashboard.'],
    token: ['API token', 'Create a temporary, scoped API token. Search for cloudflared to find the connector. Skip Argo Tunnel (Legacy). DNS Edit applies to every record in the selected domain, so limit the token to that domain and revoke it after setup.'],
    attach: ['Tunnel token', 'Use the connector token for your own dedicated tunnel. Anyone who manages this tunnel can change the local services it routes to. Do not paste a token from an invitation or a third party.'],
    test: ['What does the test check?', 'Burnboard looks up the public hostname and verifies this hub’s certificate through the tunnel. It retries temporary DNS failures up to three times. A new DNS record may take longer to appear.'],
    access: ['Which route will teammates use?', 'Verified tunnels issue Internet invitations. While paused, new invitations use the direct hub address. A loopback address only works on the hub itself. Existing invitations keep their original route.'],
    role: ['Choose the least access needed', 'Members read assigned team reports. Managers can also change their budgets. Admins can see all usage and manage every device. Each device represents one trusted user.'],
    repos: ['Repository visibility', 'On a hub, every selected workstation can see team reports for the selected repositories, including history. In LAN pairing, these selections only filter usage.'],
    sync: ['Understanding freshness', 'Workstations sync about once a minute. A scan or receipt older than three minutes is stale. Check that Burnboard is running and connected before relying on totals.'],
  };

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
    function position() {
      const rect = button.getBoundingClientRect();
      const x = Math.min(window.innerWidth - tip.offsetWidth - 12, Math.max(12, rect.left - 18));
      const y = rect.bottom + 10 + tip.offsetHeight <= window.innerHeight - 10
        ? rect.bottom + 10 : Math.max(10, rect.top - tip.offsetHeight - 10);
      tip.style.left = x + 'px';
      tip.style.top = y + 'px';
    }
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

  // All labels are fixed text. The same diagram follows the user's role
  // through the overview, host wizard and workstation enrollment.
  function map(element) {
    const kind = element.dataset.map, pair = kind === 'lan', direct = kind === 'direct';
    const left = pair ? 'Computer A' : direct || kind === 'join' ? 'You' : 'Workstations';
    const right = pair ? 'Computer B' : kind === 'operator' ? 'This hub' : 'Team hub';
    const description = pair ? 'Two computers exchange usage directly over a private network.'
      : direct ? 'This workstation connects directly to a private hub.'
      : 'Workstations send usage through Cloudflare to one team hub. Reports return through the same tunnel.';
    const computer = '<rect x="-24" y="-18" width="48" height="30" rx="4"/><path d="M0 12v7m-12 0h24"/>';
    const group = '<rect x="-18" y="-22" width="42" height="27" rx="3"/><rect x="-25" y="-13" width="42" height="27" rx="3"/><path d="M-4 14v7m-10 0H6"/>';
    const hub = '<rect x="-22" y="-20" width="44" height="17" rx="4"/><rect x="-22" y="3" width="44" height="17" rx="4"/><path d="M-14 -12h4m-4 24h4M1 -12h12M1 12h12"/>';
    const cloud = '<path d="M-17 12a11 11 0 0 1-1-22a18 18 0 0 1 34-1a12 12 0 1 1 3 23Z"/>';
    const node = (x, icon, title) => `<g transform="translate(${x} 51)">${icon}</g><text x="${x}" y="102">${title}</text>`;
    element.innerHTML = `<svg viewBox="0 0 400 120" role="img" aria-label="${description}">
      ${node(62, pair || direct || kind==='join' ? computer : group,left)}
      ${node(338, pair ? computer : hub,right)}
      ${pair ? '<path d="M104 43h192l-7-6m7 6-7 6M296 59H104l7-6m-7 6 7 6"/><text x="200" y="31">Usage both ways</text><text x="200" y="84">Private network</text>'
        : direct ? '<path d="M104 51h192l-7-6m7 6-7 6"/><text x="200" y="35">Usage</text><text x="200" y="84">Private network</text>'
        : node(200,cloud,'Cloudflare') + '<path d="M100 51h57l-7-6m7 6-7 6M243 51h57l-7-6m7 6-7 6"/><text x="127" y="35">Usage</text><text x="272" y="35">Tunnel</text>'}
      </svg>`;
  }

  function tunnel(data) {
    $('#wanOption .share-eyebrow span').textContent = !data.hostname ? 'Hub only' : !data.enabled ? 'Paused' :
      data.issue || data.checked?.ok === false ? 'Check route' : data.verified ? 'Configured' : 'Verify route';
    $('#sharingCurrent').textContent = data.hostname
      ? (data.enabled ? 'Hub configured for ' : 'Tunnel paused for ') + data.hostname + '. Use Cloudflare Tunnel to check the connection.'
      : 'This computer hosts the hub. Set up Cloudflare Tunnel before inviting remote workstations.';
  }

  function mount(info) {
    const guide = $('#sharingGuide'), toggle = $('#sharingOptions');
    const local = !info.enabled && !info.join;
    guide.hidden = !local;
    toggle.hidden = local;
    if (local) {
      $('#teamNew').hidden = $('#teamRefresh').hidden = true;
      $('#teamSubtitle').textContent = 'Local only · Sharing is off';
      $('#sharingCurrent').textContent = 'Compare the options below. Viewing setup instructions keeps your data on this computer.';
    } else if (info.join) {
      $('#sharingCurrent').textContent = 'This workstation is ready for an invitation. Choose Join a team to return to enrollment.';
    } else {
      const card = info.hub ? $('#wanOption') : $('#lanOption');
      card.classList.add('share-current');
      card.querySelector('.share-eyebrow span').hidden = false;
      $('#sharingCurrent').textContent = !info.hub
        ? 'You are using LAN pairing. Both machines keep a copy of the shared usage. Changing modes requires a restart.'
        : info.viaTunnel ? 'This workstation connects through Cloudflare. Your administrator manages the tunnel.'
          : 'This workstation connects directly to a private team hub. No tunnel is needed on the private network.';
      if (info.hub && !info.viaTunnel) card.querySelector('.share-eyebrow span').textContent = 'Private hub';
    }
    guide.querySelectorAll('pre').forEach(pre => {
      const copy = document.createElement('button');
      copy.textContent = 'Copy command';
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(pre.textContent); copy.textContent = 'Copied'; }
        catch { window.getSelection().selectAllChildren(pre); copy.textContent = 'Copy selected text'; }
      };
      pre.after(copy);
    });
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
        toggle.click();
        $('#joinSpoke textarea').focus();
        return;
      }
      const section = document.getElementById(id);
      const show = section.hidden;
      for (const other of guide.querySelectorAll('.share-steps')) other.hidden = true;
      for (const action of guide.querySelectorAll('[data-plan]')) action.setAttribute('aria-expanded','false');
      section.hidden = !show;
      if (show) {
        e.target.setAttribute('aria-expanded','true');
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
  return { mount, tunnel, joinMap };
})();
