'use strict';

// Reuse Usage's clock, pricing, filters and request breakdown in every shared
// view. The local panels keep their own filters and private drilldowns.
window.BurnboardCompare = (() => {
  const views = {
    history: ['History', 'day', '30d'],
    trends: ['Trends', 'repo', '30d'], usage: ['Usage', 'model', '30d'],
    agents: ['Agents', 'provider', '30d'], economy: ['Economy', 'repo', '30d'],
  };
  const palette = ['var(--accent)', '#e8875a', 'var(--green)', 'var(--purple)', 'var(--yellow)', '#42bdc7', '#e878ae', 'var(--fg)'];
  const kinds = { team:'Team', station:'Member', repo:'Repo' };
  const assigned = new Map();
  let colors = [];
  const color = i => colors[i] || palette[i % palette.length];
  function matchColors(keys) {
    for (const key of assigned.keys()) if (!keys.includes(key)) assigned.delete(key);
    colors = keys.map(key => {
      if (!assigned.has(key)) assigned.set(key, palette.find(c => ![...assigned.values()].includes(c)));
      return assigned.get(key);
    });
  }
  const active = name => Object.hasOwn(views, name) && new URLSearchParams(location.hash.split('?')[1]).has('compare');
  function url(page, keys, scope = 'team', mode, range) {
    const q = new URLSearchParams({ scope });
    if (mode) q.set('mode', mode);
    if (range) q.set('range', range);
    for (const key of keys) q.append('compare', key);
    return '#' + page + '?' + q;
  }
  function navigation(keys = [], scope, mode, range) {
    const shortcut = $('#activityCompare');
    if (!shortcut.hidden && curTab !== 'running') {
      shortcut.href = keys.length ? url('usage', keys, scope, mode, range) : shortcut.dataset.defaultUrl;
      shortcut.textContent = keys.length ? 'Resume comparison in Usage →' : 'Compare teams in Usage →';
    }
    for (const name of Object.keys(views)) {
      const a = $('#tabs [data-tab="' + name + '"]');
      a.href = keys.length ? url(name, keys, scope, mode, range) : '#' + name;
    }
  }

  function mount(onChange) {
    const picker = $('#comparePicker'), choices = $('#compareChoices');
    let stations = [], repos = [], keys = [], hub = false;
    function setup(info) {
      hub = info.hub;
      stations = info.stations.map(s => s.name);
      repos = info.repos;
      const shortcut = $('#activityCompare');
      shortcut.dataset.defaultUrl = url('usage', stations.slice(0,8).map(s => 'station:' + s), 'team', 'tokens', '24h') + '&measure=requests';
      shortcut.href = shortcut.dataset.defaultUrl;
      shortcut.hidden = !stations.length;
      for (const name of Object.keys(views)) {
        if (name === 'usage') continue;
        const header = $('#tab-' + name + ' > h2');
        const link = header.querySelector('.compare-open') || document.createElement('a');
        link.hidden = !stations.length;
        link.className = 'compare-open';
        link.textContent = 'Compare teams';
        link.href = url(name, stations.slice(0,8).map(s => 'station:' + s), 'team', name === 'economy' ? 'cost' : 'tokens', views[name][2]);
        if (!link.isConnected) header.prepend(link);
      }
    }
    function render(next, teams, scope, mode, range) {
      keys = next;
      matchColors(keys);
      const comparing = !!keys.length;
      const team = teams.find(t => 'group:' + t.id === scope);
      const single = stations.includes(scope);
      $('#compareHint').textContent = team || single
        ? 'Every line is filtered to ' + (team?.name || scope) + (hub ? '. Select Shared usage to compare across your teams.' : '. Select Both workstations to compare across the whole pilot.')
        : hub && !stations.length ? 'Ask a hub administrator to add your workstation to a team.' : 'Members are workstations. Other includes all unnamed repositories.';
      const options = [
        ['team','Teams', teams.map(t => [t.id, t.name])],
        ['station','Members', (team?.stations || (single ? [scope] : stations)).map(s => [s,s])],
        ['repo','Projects / repos', (team?.repos || repos).map(r => [r,r])],
      ];
      // A narrower scope can hide a previously selected line. Keep it removable.
      const offered = new Set(options.flatMap(([kind, , items]) => items.map(([id]) => kind + ':' + id)));
      const missing = keys.filter(key => !offered.has(key));
      const focused = document.activeElement?.dataset.line;
      choices.innerHTML = options.map(([kind, title, items]) => {
        const all = items.length > 1 && items.length <= palette.length;
        return `<div><div class="compare-head"><b>${title}</b>${all ? `<button data-only="${kind}">Compare all</button>` : ''}</div>
          ${items.map(([id,label]) => {
            const key = kind + ':' + id;
            const checked = keys.includes(key);
            return `<label><input type="checkbox" data-line="${attr(key)}" ${checked ? 'checked' : keys.length >= palette.length ? 'disabled' : ''}>${esc(label)}</label>`;
          }).join('') || '<a href="#teams">Open Teams →</a>'}</div>`;
      }).join('');
      if (missing.length) {
        choices.insertAdjacentHTML('beforeend', '<div><b>Outside this selection</b>' + missing.map(key =>
          `<label><input type="checkbox" checked data-line="${attr(key)}">${esc(key)}</label>`
        ).join('') + '</div>');
      }
      if (focused) [...choices.querySelectorAll('input')].find(el => el.dataset.line === focused)?.focus({preventScroll:true});
      picker.querySelector('summary').textContent = comparing ? 'Edit lines (' + keys.length + ')' : 'Compare teams';
      const exit = $('#compareExit');
      exit.hidden = !comparing || mode === 'limits';
      exit.href = '#' + curTab;
      exit.textContent = 'Back to local ' + views[curTab][0];
      navigation(mode === 'limits' ? [] : keys, scope, mode, range);
    }
    choices.onchange = e => {
      const key = e.target.dataset.line;
      if (!key) return;
      keys = e.target.checked ? [...keys, key] : keys.filter(k => k !== key);
      onChange(keys);
    };
    choices.onclick = e => {
      const kind = e.target.dataset.only;
      if (!kind) return;
      picker.open = false;
      const group = e.target.closest('.compare-head').parentElement;
      onChange([...group.querySelectorAll('input')].map(el => el.dataset.line));
    };
    const close = () => { picker.open = false; picker.querySelector('summary').focus(); };
    $('#compareDone').onclick = close;
    picker.onkeydown = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('click', e => { if (!e.composedPath().includes(picker)) picker.open = false; });
    return { setup, render };
  }
  return { active, views, color, kinds, url, navigation, mount };
})();
