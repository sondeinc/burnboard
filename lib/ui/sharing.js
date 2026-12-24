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

  function join() {
    const form = $('#joinSpoke'), input = form.elements.invitation, button = form.querySelector('button.ta-primary');
    const destination = $('#joinDestination');
    $('#teamRefresh').hidden = $('#teamNew').hidden = true;
    $('#teamSubtitle').textContent = 'Connect this workstation to a shared hub.';
    form.hidden = false;
    input.oninput = () => {
      button.disabled = true;
      const text = input.value.trim();
      window.BurnboardGuide.joinMap(text.startsWith('bb1.'));
      destination.textContent = text ? 'Check the invitation code.' : '';
      try {
        const data = JSON.parse(atob(text.slice(4).replaceAll('-', '+').replaceAll('_','/')));
        if (!data.ca || !data.code || !['bb1.', 'bb2.'].includes(text.slice(0,4))) return;
        const name = text.startsWith('bb2.') ? data.tunnel : data.host;
        if (!name || typeof name !== 'string') return;
        destination.textContent = 'Destination · ' + name;
        button.disabled = false;
      } catch { /* Incomplete input. */ }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = input.disabled = true;
      destination.textContent = 'Connecting to the hub…';
      try {
        await send('join', { invitation:input.value });
        input.value = '';
        location.reload();
      } catch (error) {
        button.disabled = input.disabled = false;
        destination.textContent = error.message;
      }
    };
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
      $('#cfDomain').hidden = label.disabled = domain.disabled = !auto;
      $('#cfManual').hidden = hostname.disabled = auto;
      const help = $('[data-tip="token"]');
      help.dataset.tokenKind = method.value;
      help.setAttribute('aria-label', auto ? 'Help · API token' : 'Help · Tunnel token');
      $('#cfTokenLabel').textContent = auto ? 'Cloudflare API token' : 'Tunnel token';
      $('#cfHelp').textContent = auto
        ? 'Burnboard discards the API token after setup. Revoke it after verifying the connection.'
        : 'Use a dedicated tunnel. Paste only its token. Burnboard saves the connector token in the private hub directory.';
      $('#cfPolicies').hidden = !auto;
      $('#cfZoneName').textContent = domain.value.trim() || 'your domain';
      $('#cfPreview').textContent = auto
        ? 'Create a new proxied CNAME for ' + (label.value || '…') + '.' + (domain.value || '…') + '. Existing records are never overwritten.'
        : 'In Cloudflare, route this hostname to ' + state.origin + ' using HTTP and path ^/burnboard/v1$. Keep the dashboard port private.';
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
        $('#cfRunning').textContent = !data.enabled ? 'Paused' : data.running ? 'Running' : 'Stopped';
        $('#cfCheck').textContent = data.checked
          ? (data.checked.ok ? 'Verified' : 'Failed') + ' · ' + new Date(data.checked.at).toLocaleTimeString()
          : 'Not tested this session';
        $('#cfInvites').textContent = data.enabled && data.verified ? 'Over the Internet' : 'Direct connection only';
        $('#cfAdvice').textContent = data.issue || (!data.enabled
          ? 'The local connector is off. DNS and the tunnel remain in Cloudflare.'
          : data.checked?.ok ? 'Hub identity verified. Use Invite workstation to add a teammate.'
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
    dialog.onclose = () => { token.value = ''; };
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
  return { mount:info => info.join ? join() : wizard() };
})();
