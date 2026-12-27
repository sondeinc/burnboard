'use strict';

window.BurnboardSharing = (() => {
  async function send(action, args = {}) {
    const response = await fetch('/api/sharing', {
      method:'POST', headers:{ 'Content-Type':'application/json' },
      body:JSON.stringify({ action, ...args }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Check the hub and retry.');
    return data;
  }

  // Local health stays available even when the team hub cannot be reached.
  function membership() {
    const badge = $('#sharingStatus'), label = $('#sharingStatus span');
    const title = $('#membershipTitle'), detail = $('#membershipDetail'), notice = $('#membershipMessage');
    const spoke = $('#shareSpoke'), hub = $('#shareHub'), pilot = $('#sharePilot'), off = $('#shareOff');
    const names = { hub:'Team hub', spoke:'Team spoke', pilot:'Peer to peer' };
    let current, changing = false, checking = false;

    // A disabled button can't receive keyboard focus. Its wrapper provides
    // the same explanation for hover, touch and keyboard navigation.
    const wanButtons = [$('#joinWan'), $('#wanJoin')], hint = $('#wanJoinHint');
    const hideHint = () => { hint.hidden = true; };
    for (const button of wanButtons) {
      const wrapper = button.parentElement;
      wrapper.onmouseenter = wrapper.onfocus = wrapper.onclick = () => {
        if (!current?.viaTunnel || button.hidden) return;
        hint.hidden = false;
        window.BurnboardGuide.positionTip(wrapper,hint);
      };
      wrapper.onmouseleave = wrapper.onblur = hideHint;
      button.onclick = () => {
        if (current && !changing && !current.viaTunnel) join(current, true);
      };
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hideHint(); });
    document.addEventListener('scroll', () => {
      if (hint.hidden) return;
      const focused = document.activeElement;
      if (wanButtons.some(button => button.parentElement === focused) && focused.matches(':focus-visible'))
        window.BurnboardGuide.positionTip(focused,hint);
      else hideHint();
    }, true);

    function render(info) {
      const local = info.mode === 'standalone';
      const stale = info.lastSync && Date.now() - info.lastSync > 180000;
      const sync = info.paused ? 'Sync paused' : info.failed ? 'Sync failed' : stale ? 'Sync stale'
        : info.lastSync ? 'Sharing usage' : info.syncing ? 'Syncing usage' : 'Awaiting sync';
      const count = info.assignments;
      const teams = !Number.isInteger(count) ? '' : count === 0 ? ' · No team assigned'
        : count === 1 ? ' · 1 team' : ' · ' + count + ' teams';
      const name = info.operator ? 'Team hub' : info.viaTunnel ? 'Team spoke · WAN' : names[info.mode];
      const text = local ? 'Standalone · Sharing off' : name + ' · ' + sync + teams;
      const state = info.issue ? 'warning' : local ? 'off' : sync === 'Sharing usage' ? 'sharing' : 'warning';
      badge.dataset.state = state;
      const summary = info.issue ? 'Standalone · Check settings' : text;
      if (label.textContent !== summary) title.textContent = label.textContent = summary;
      detail.textContent = local ? 'Usage stays on this workstation. Sharing includes available usage history. Thread content stays private.'
        : [info.local, info.endpoint || info.peer, info.lastSync && 'Last sync ' + new Date(info.lastSync).toLocaleString(),
           'Live threads stay local. Turning off sharing keeps enrollment and shared history.'].filter(Boolean).join(' · ');
      spoke.hidden = hub.hidden = pilot.hidden = !local;
      const enabled = info.shareUtilization === true;
      $('#wsSharing').hidden = typeof info.shareUtilization !== 'boolean';
      $('#wsSharingTitle').textContent = 'Workstation utilization · ' + (enabled ? 'Sharing on' : 'Local only');
      $('#wsPrivacy').textContent = enabled ? 'Utilization shared · Manage in Teams →' : 'Utilization local only · Teams →';
      $('#wsToggle').textContent = enabled ? 'Stop sharing utilization' : 'Share utilization';
      $('#wsSharingState').textContent = info.utilizationState === 'failed'
        ? (enabled ? 'Could not send utilization. Check that your hub is up to date. Retrying at the next sync.'
          : 'Sharing stopped locally. The last hub reading expires within two minutes.')
        : info.utilizationState === 'pending' ? 'Updating the hub…' : '';
      if (current?.utilizationState === 'pending' && info.utilizationState === 'sent' && !$('#tab-teams').hidden)
        $('#teamRefresh').click();
      const canJoin = local || (info.mode === 'spoke' && !info.operator);
      const connected = canJoin && !!info.viaTunnel;
      if (!connected) hideHint();
      $('#wanJoinLan').hidden = !info.lanEndpoint;
      for (const button of wanButtons) {
        button.hidden = !canJoin;
        button.disabled = connected;
        const wrapper = button.parentElement;
        if (connected) {
          wrapper.tabIndex = 0;
          wrapper.setAttribute('aria-describedby',hint.id);
        } else {
          wrapper.removeAttribute('tabindex');
          wrapper.removeAttribute('aria-describedby');
        }
      }
      const saved = canJoin ? info.savedSpokes || [] : [];
      $('#savedSpokes').hidden = !saved.length;
      if (saved.length && !current) {
        $('#savedSpokeList').replaceChildren(...saved.map(item => {
          const button = document.createElement('button');
          const name = item.name + ' · ' + item.endpoint;
          button.textContent = name;
          button.onclick = () => change({action:'useSpoke', id:item.id, currentId:info.enrollmentId},
            'Switch to ' + name + ' and share usage history there? Only this workstation identity will sync.');
          return button;
        }));
      }
      off.hidden = local && !info.issue;
      $('#returnLan').hidden = !info.lanEndpoint;
      off.textContent = local ? 'Keep standalone' : 'Turn off sharing';
      spoke.textContent = info.enrolled ? 'Reconnect to hub' : 'Join a team';
      hub.textContent = info.hosted ? 'Resume hosting' : 'Host a hub';
      pilot.textContent = info.paired ? 'Enable peer sharing' : 'Pair computers';
      if (!current) notice.textContent = info.issue || '';
      current = info;
    }

    async function refresh() {
      if (changing || checking || document.hidden) return;
      checking = true;
      try {
        const response = await fetch('/api/sharing');
        if (!response.ok) throw Error();
        const info = await response.json();
        if (changing || info.busy) return;
        // Rebuild scope menus and discard any previously visible team data
        // when another tab changes the mode.
        if (current && (current.mode !== info.mode || current.endpoint !== info.endpoint ||
            current.enrollmentId !== info.enrollmentId)) return location.reload();
        render(info);
      } catch {
        title.textContent = label.textContent = 'Sharing status unavailable';
        badge.dataset.state = 'warning';
      } finally { checking = false; }
    }

    async function change(command, prompt) {
      if (changing || !confirm(prompt)) return;
      changing = true;
      notice.textContent = command.action === 'switchRoute' ? 'Checking the new connection to this hub…' : 'Updating sharing…';
      const buttons = $('#membership').querySelectorAll('button:enabled');
      buttons.forEach(button => button.disabled = true);
      try {
        await send(command.action, command);
        location.reload();
      } catch (error) {
        notice.textContent = error.message;
        changing = false;
        buttons.forEach(button => button.disabled = false);
        refresh();
      }
    }
    $('#wsToggle').onclick = () => {
      const enabled = !current.shareUtilization;
      change({action:'shareUtilization',enabled,currentId:current.enrollmentId}, enabled
        ? 'Share workstation utilization for ' + current.local + ' with your teammates and hub admins? This choice is saved for this enrollment. Agent activity stays local.'
        : 'Stop sharing utilization for ' + current.local + '? Usage reports will continue to sync.');
    };
    $('#switchWan').onclick = () => {
      const hostname = $('#wanAccess').dataset.hostname;
      change({action:'switchRoute',route:'wan',hostname}, 'Switch this workstation to WAN through ' + hostname + '? Burnboard will verify the hub first. Your team, history and LAN settings will be kept.');
    };
    $('#returnLan').onclick = () => change({action:'switchRoute',route:'lan'}, 'Switch this workstation back to the same hub over LAN at ' + current.lanEndpoint + '?');
    off.onclick = () => change({action:'disable'}, current.mode === 'hub'
      ? 'Stop this hub and its tunnel for all teammates? Enrollment and shared history will be kept.'
      : 'Use standalone mode? No further usage will be shared. Enrollment and previous uploads will be kept.');
    hub.onclick = () => change({action:'enable',mode:'hub'}, 'Host the team hub and contribute all available usage history? Any enabled tunnel will start too.');
    spoke.onclick = () => {
      if (current.enrolled) return change({action:'enable',mode:'spoke'}, 'Reconnect and share all available usage history with ' + (current.endpoint || 'the saved hub') + '?');
      join(current, false);
    };
    pilot.onclick = () => {
      if (current.paired) return change({action:'enable',mode:'pilot'}, 'Exchange all available usage history with ' + (current.peer || 'the configured peer') + '? Both computers keep a copy.');
      if ($('#pairSteps').hidden) $('[data-plan="pairSteps"]').click();
      $('#pairSteps').scrollIntoView({block:'center'});
    };
    refresh();
    setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
  }

  function join(info, wan) {
    const form = $('#joinSpoke'), input = form.elements.invitation, button = form.querySelector('button.ta-primary');
    if (input.disabled) return;
    const destination = $('#joinDestination'), cancel = $('#cancelJoin');
    const source = $(wan ? '#joinWan' : '#shareSpoke');
    const expand = visible => {
      form.hidden = !visible;
      for (const id of ['#joinWan','#wanJoin','#shareSpoke'])
        $(id).setAttribute('aria-expanded', String(visible && (wan === (id !== '#shareSpoke'))));
    };
    $('#joinTitle').textContent = wan ? 'Join WAN with code' : 'Join a team';
    $('#joinHelp').textContent = wan
      ? 'Paste the single-use Burnboard invitation from your administrator. WAN codes start with bb2. Keep Cloudflare tokens out of this form.'
      : 'Paste a single-use invitation from a trusted administrator. Check the destination before sharing your history.';
    $('#joinCurrent').hidden = !info.enrolled;
    $('#joinCurrent').textContent = info.enrolled
      ? 'Your saved workstation is ' + info.local + ' at ' + info.endpoint + '. A new code creates a separate identity with its own access. You can switch back under Switch saved workstation.'
      : '';
    button.textContent = wan ? 'Join WAN and share usage' : 'Join and share usage';
    input.placeholder = wan ? 'bb2.…' : 'bb1.… or bb2.…';
    cancel.onclick = () => {
      input.value = destination.textContent = '';
      expand(false);
      source.focus();
    };
    let target;
    input.oninput = () => {
      button.disabled = true;
      target = null;
      const text = input.value.trim();
      window.BurnboardGuide.joinMap(!wan && text.startsWith('bb1.'));
      destination.textContent = text ? 'Paste a complete Burnboard invitation code.' : '';
      if (wan && text && !text.startsWith('bb2.')) {
        destination.textContent = text.startsWith('bb1.') ? 'This is a LAN code. Ask for a WAN invitation.'
          : 'A WAN invitation starts with bb2. Ask your administrator for a Burnboard code.';
        return;
      }
      try {
        const data = JSON.parse(atob(text.slice(4).replaceAll('-', '+').replaceAll('_','/')));
        if (!data.ca || !data.code || !['bb1.', 'bb2.'].includes(text.slice(0,4))) return;
        const name = text.startsWith('bb2.') ? data.tunnel : data.host;
        if (!name || typeof name !== 'string') return;
        target = name;
        destination.textContent = 'Destination · ' + name + (info.enrolled && name === info.endpoint
          ? ' · You already have access here. To join another team as ' + info.local + ', ask an admin to add that alias instead.' : '');
        button.disabled = false;
      } catch { /* Incomplete input. */ }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled || !target) return;
      if (info.enrolled && !confirm('Use a new workstation identity at ' + target + ' and share all available usage history? ' +
          info.local + ' will stay saved. Only the new identity will sync.')) return;
      cancel.disabled = button.disabled = input.disabled = true;
      destination.textContent = 'Connecting to the hub…';
      try {
        await send(wan ? 'joinWan' : 'join', { invitation:input.value, currentId:info.enrollmentId });
        input.value = '';
        location.reload();
      } catch (error) {
        cancel.disabled = button.disabled = input.disabled = false;
        destination.textContent = error.message;
      }
    };
    expand(true);
    input.oninput();
    input.focus();
  }

  function wizard() {
    const dialog = $('#cfWizard'), open = $('#cfOpen'), form = $('#cfRoute');
    const { method, domain, label, hostname, token } = form.elements;
    const notice = $('#cfNotice');
    const control = action => dialog.querySelector('[data-cf="' + action + '"]');
    let state, busy = false;
    open.hidden = false;
    function preview() {
      const auto = method.value === 'publish';
      $('#cfCreateGuide').hidden = !auto;
      $('#cfDomain').hidden = label.disabled = domain.disabled = !auto;
      $('#cfManual').hidden = hostname.disabled = auto;
      const help = $('[data-tip="token"]');
      help.dataset.tokenKind = method.value;
      help.setAttribute('aria-label', auto ? 'Help · API token' : 'Help · Tunnel token');
      $('#cfTokenLabel').textContent = auto ? 'Cloudflare API token' : 'Tunnel token';
      $('#cfHelp').textContent = auto
        ? 'Burnboard discards the API token after setup. Revoke it after verifying the connection.'
        : 'Burnboard saves this connector token in the private hub directory. No API token is needed.';
      $('#cfPolicies').hidden = !auto;
      $('#cfTunnelToken').hidden = auto;
      token.setAttribute('aria-describedby', (auto ? 'cfPolicies' : 'cfTunnelToken') + ' cfHelp');
      $('#cfZoneName').textContent = domain.value.trim() || 'your domain';
      $('#cfPreview').textContent = auto
        ? 'Create a new proxied CNAME for ' + (label.value || '…') + '.' + (domain.value || '…') + '. Existing records are never overwritten.'
        : 'Use path ^/burnboard/v1$ and service ' + state.origin + ' for this hostname. You can finish the route after connecting.';
      $('#cfPublish').textContent = auto ? 'Create tunnel and DNS' : 'Connect tunnel';
    }
    function render(data) {
      state = data;
      window.BurnboardGuide.tunnel(data);
      const step = data.hostname ? 2 : data.version ? 1 : 0;
      ['#cfInstall','#cfRoute','#cfHealth'].forEach((id,i) => {
        $(id).hidden = i !== step;
        const item = $('#cfSteps').children[i];
        if (i === step) item.setAttribute('aria-current','step');
        else item.removeAttribute('aria-current');
      });
      open.textContent = 'Cloudflare Tunnel' + (!data.hostname ? ' · Set up' : !data.enabled ? ' · Paused'
        : data.issue || data.checked?.ok === false ? ' · Check connection' : data.verified ? ' · Configured' : ' · Verify');
      if (!step) {
        $('#cfVersion').textContent = data.download
          ? 'Download cloudflared ' + data.download + ' from Cloudflare’s GitHub release and verify it locally. No sudo needed.'
          : 'Install cloudflared 2025.4.0 or later on this host and check again.';
        control('install').hidden = !data.download;
      } else if (step === 1) preview();
      else {
        $('#cfHostname').textContent = data.hostname;
        const routeGuide = $('#cfRouteGuide');
        routeGuide.hidden = !!data.tunnelId || !data.enabled || data.verified;
        if (!routeGuide.hidden) {
          $('#cfRouteHost').textContent = data.hostname;
          $('#cfRouteOrigin').textContent = data.origin;
          $('#cfRouteAddress').textContent = new URL(data.origin).host;
          routeGuide.open = true;
        }
        $('#cfRunning').textContent = !data.enabled ? 'Paused' : data.running ? 'Running' : 'Stopped';
        $('#cfCheck').textContent = data.checked
          ? (data.checked.ok ? 'Verified' : 'Failed') + ' · ' + new Date(data.checked.at).toLocaleTimeString()
          : 'Not tested this session';
        $('#cfInvites').textContent = data.enabled && data.verified ? 'Over the Internet' : 'Direct connection only';
        $('#cfInvite').hidden = !(data.enabled && data.verified && data.running && !data.issue);
        $('#cfAdvice').textContent = data.issue || (!data.enabled
          ? 'The local connector is off. DNS and the tunnel remain in Cloudflare.'
          : data.verified && data.running ? 'Use Invite via WAN for new workstations. Existing LAN workstations can switch to WAN from their own Teams page.'
          : data.checked?.dnsFailed ? 'DNS could not find this hostname after retries. Check the DNS record in Cloudflare, wait a minute, then select Test connection.'
          : data.checked ? 'Allow time for DNS, then retry. Check the tunnel token, WebSockets, the origin route and outbound port 7844.'
          : 'Test the public connection to verify the hub certificate before issuing Internet invitations.');
        control('pause').hidden = control('test').hidden = !data.enabled;
        control('resume').hidden = control('forget').hidden = data.enabled;
      }
    }
    async function run(action, args) {
      if (busy) return;
      busy = true;
      const buttons = dialog.querySelectorAll('button,input,select');
      buttons.forEach(b => b.disabled = true);
      notice.textContent = action === 'test' ? 'Checking the public route and hub certificate. Temporary DNS failures retry automatically…' : 'Working…';
      try {
        const data = await send(action,args);
        notice.textContent = '';
        render(data);
      } catch (e) {
        notice.textContent = e.message;
      } finally {
        busy = false;
        buttons.forEach(b => b.disabled = false);
        if (!form.hidden && state) preview();
      }
    }
    open.onclick = () => { dialog.showModal(); run('status'); };
    $('#cfClose').onclick = () => dialog.close();
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    dialog.onclose = () => {
      token.value = '';
      if (!$('#hubEnrollment').open) $('#teamRefresh').click();
    };
    $('#cfInvite').onclick = () => {
      dialog.close();
      $('#wanAccess').dataset.hostname = state.hostname;
      $('#inviteWan').click();
    };
    method.onchange = () => { token.value = ''; preview(); };
    label.oninput = domain.oninput = preview;
    form.onsubmit = e => {
      e.preventDefault();
      const args = Object.fromEntries(new FormData(form));
      token.value = '';
      run(method.value,args);
    };
    dialog.onclick = e => {
      const action = e.target.dataset.cf;
      if (!action) return;
      if (action === 'forget' && !confirm('Remove this local connection and token? Delete the DNS record and tunnel separately in Cloudflare.')) return;
      run(action);
    };
    run('status');
  }
  return { membership, mount:wizard };
})();
