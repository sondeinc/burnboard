'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const marker = 'Managed by Burnboard service install';

function linuxUnit(args) {
  // Disable environment expansion with ':' and escape systemd specifiers.
  const command = args.map(arg => '"' + arg.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%') + '"').join(' ');
  return `# ${marker}
[Unit]
Description=Burnboard dashboard and usage sync

[Service]
ExecStart=:${command}
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`;
}

function launchAgent(name, args) {
  const xml = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${marker} -->
<plist version="1.0">
<dict>
  <key>Label</key><string>${name}</string>
  <key>ProgramArguments</key>
  <array>
    ${args.map(arg => '<string>' + xml(arg) + '</string>').join('\n    ')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
`;
}

function unixService({ platform, port, args, run, uid = process.getuid?.(), home = os.homedir(), config = process.env.XDG_CONFIG_HOME }) {
  const mac = platform === 'mac';
  const name = mac ? 'com.burnboard.client.' + port : 'burnboard-client-' + port + '.service';
  const file = mac ? path.join(home, 'Library', 'LaunchAgents', name + '.plist')
    : path.join(config || path.join(home, '.config'), 'systemd', 'user', name);
  const domain = mac && 'gui/' + uid;
  const target = domain + '/' + name;
  const ctl = (...params) => run('systemctl', '--user', ...params);
  function state() {
    if (!mac) return ctl('show', name, '-p', 'ActiveState', '--value');
    try {
      const info = run('/bin/launchctl', 'print', target);
      return info.split('\n').some(line => line.trim() === 'state = running') ? 'active' : 'loaded';
    } catch (error) {
      if (error.status === 113 || error.stderr?.includes('Could not find service')) return 'inactive';
      throw error;
    }
  }
  function installed() {
    if (!fs.existsSync(file)) return false;
    if (!fs.lstatSync(file).isFile() || !fs.readFileSync(file, 'utf8').includes(marker)) {
      throw Error('Refusing to replace an unrelated file: ' + file);
    }
    return true;
  }
  function uninstall() {
    if (!installed()) return;
    if (mac) {
      if (state() !== 'inactive') run('/bin/launchctl', 'bootout', target);
    } else {
      ctl('disable', '--now', name);
    }
    fs.unlinkSync(file);
    if (!mac) ctl('daemon-reload');
  }
  return {
    name, file, uninstall,
    status: () => installed() ? name + ': ' + state() : name + ' is not installed',
    running: () => installed() && state() === 'active',
    install() {
      if (args.some(arg => [...arg].some(c => c.charCodeAt(0) < 32))) throw Error('Invalid installation path.');
      if (installed() || (mac ? state() !== 'inactive' : ctl('show', name, '-p', 'LoadState', '--value') !== 'not-found')) {
        throw Error(name + ' already exists. Check service status.');
      }
      fs.mkdirSync(path.dirname(file), { recursive:true, mode:0o700 });
      fs.writeFileSync(file, mac ? launchAgent(name, args) : linuxUnit(args), { flag:'wx', mode:0o600 });
      try {
        if (mac) run('/bin/launchctl', 'bootstrap', domain, file);
        else {
          ctl('daemon-reload');
          ctl('enable', '--now', name);
        }
      } catch (error) {
        uninstall();
        throw error;
      }
    },
  };
}

module.exports = { unixService, linuxUnit, launchAgent };
