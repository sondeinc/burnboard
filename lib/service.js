'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stableNodePath } = require('./stable-node');
const net = require('node:net');
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');

function options([action, ...args]) {
  const usage = 'Usage: burnboard service install|status|uninstall [--port 4317]';
  if (!['install', 'status', 'uninstall'].includes(action) ||
      (args.length && (args.length !== 2 || args[0] !== '--port'))) throw Error(usage);
  const port = Number(args[1] ?? 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error(usage);
  return { action, port };
}

function launcher({ distro, user, unit, port, node, server }) {
  // Keep wsl.exe attached to the transient unit for its entire lifetime.
  // A detached systemd service alone cannot keep WSL alive.
  const args = ['-d', distro, '-u', user, '--cd', '/', '--exec',
    '/usr/bin/systemd-run', '--user', '--wait', '--collect', '--quiet',
    '--unit=' + unit, '--property=Restart=always', '--property=RestartSec=10s',
    '--working-directory=' + path.dirname(server), node, server,
    '--port', String(port), '--no-spin-check'];
  // WScript.Shell.Run expands %variables% even inside quotes. No cmd or shell.
  const command = args.map(value => {
    if (['%', '"', '\\', '\n', '\r', '\t'].some(c => value.includes(c))) {
      throw Error('Unsupported character in WSL name, username or installation path.');
    }
    if (!value.includes(' ')) return value;
    return '"' + value + '"';
  }).join(' ');
  return [
    'var shell = new ActiveXObject("WScript.Shell");',
    'var exe = shell.ExpandEnvironmentStrings("%SystemRoot%") + "\\\\System32\\\\wsl.exe";',
    'WScript.Quit(shell.Run(String.fromCharCode(34) + exe + ' +
      JSON.stringify('" ' + command) + ', 0, true));',
  ].join('\r\n');
}

function checkPort(port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', error => reject(error.code === 'EADDRINUSE'
      ? Error('Port ' + port + ' is busy. Stop the existing dashboard or service before installing.')
      : error));
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}

function listening(port) {
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1');
    socket.setTimeout(750, () => { socket.destroy(); resolve(false); });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function schedule(config) {
  const script = fs.readFileSync(path.join(__dirname, '../scripts/windows-service.ps1'), 'utf8');
  const data = Buffer.from(JSON.stringify(config)).toString('base64');
  const source = "$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
    data + "')) | ConvertFrom-Json\n" + script;
  const encoded = Buffer.from(source, 'utf16le').toString('base64');
  const result = spawnSync('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stdout.trim() || 'Windows Task Scheduler failed.');
  return result.stdout.trim();
}

function platformFor(platform, distro, release) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'mac';
  if (platform === 'linux') {
    if (distro) return 'wsl';
    if (release.toLowerCase().includes('microsoft')) throw Error('Run inside your WSL distribution with WSL_DISTRO_NAME set.');
    return 'linux';
  }
  throw Error('Supported platforms: Windows, WSL, macOS and Linux with systemd.');
}

// Stopping a scheduled task terminates wscript.exe, but Windows can leave
// its Node child alive. Only the managed client follows its launcher.
function watchLauncher() {
  const parent = process.ppid;
  setInterval(() => {
    try { process.kill(parent, 0); }
    catch (error) { if (error.code === 'ESRCH') process.exit(0); }
  }, 500).unref();
}

function nativeLauncher(args) {
  const command = args.map(arg => {
    if (['%', '"', '\n', '\r', '\t'].some(c => arg.includes(c))) {
      throw Error('Unsupported character in Windows installation path.');
    }
    return '"' + arg + '"';
  }).join(' ');
  // The scheduler tracks the hidden child through its waiting script host.
  return 'var shell = new ActiveXObject("WScript.Shell");\r\n' +
    'while (true) { shell.Run(' + JSON.stringify(command) + ', 0, true); WScript.Sleep(10000); }';
}

function run(command, ...args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function windowsService({ platform, port, args, distro, user }) {
  const native = platform === 'windows';
  const id = createHash('sha256').update(JSON.stringify([distro, user])).digest('hex').slice(0, 16);
  const unit = 'burnboard-wsl-' + port + '.service';
  const name = (native ? 'Burnboard-Windows-' : 'Burnboard-WSL-') + id + '-' + port;
  const property = key => run('systemctl', '--user', 'show', unit, '-p', key, '--value');
  const task = (action, launcher) => schedule({ action, name, native, launcher });
  let lastStatus;
  const status = () => lastStatus ??= task('status');
  return {
    name,
    install() {
      if (!native && property('LoadState') !== 'not-found') throw Error(unit + ' already exists. Check service status.');
      task('install', native ? nativeLauncher([...args, '--windows-service']) :
        launcher({ distro, user, unit, port, node: args[0], server: args[1] }));
    },
    status() {
      return status() + (native ? '' : '\nWSL service: ' + property('ActiveState'));
    },
    running() {
      if (!native) return property('ActiveState') === 'active';
      const running = status().includes(' is Running.');
      if (!running) lastStatus = undefined;
      return running;
    },
    uninstall() {
      task('uninstall');
      if (!native && property('Transient') === 'yes') run('systemctl', '--user', 'stop', unit);
    },
  };
}

async function main(argv) {
  const { action, port } = options(argv);
  const distro = process.env.WSL_DISTRO_NAME;
  const platform = platformFor(process.platform, distro, os.release());
  const args = [stableNodePath(), path.resolve(__dirname, '../server.js'), '--port', String(port), '--no-spin-check'];
  const service = platform === 'windows' || platform === 'wsl'
    ? windowsService({ platform, port, args, distro: platform === 'wsl' ? distro : process.env.USERDOMAIN,
      user: os.userInfo().username })
    : require('./unix-service').unixService({ platform, port, args, run });

  if (action === 'uninstall') {
    service.uninstall();
    console.log(service.name + ' removed. Sharing settings retained.');
    return;
  }
  if (action === 'install') {
    if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Hub sharing requires Node 24+.');
    await checkPort(port);
    service.install();
    try {
      const deadline = Date.now() + 15000;
      while (!await listening(port) || !service.running()) {
        if (Date.now() >= deadline) throw Error(service.name + ' failed to start. Check your service manager.');
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    } catch (error) {
      service.uninstall();
      throw error;
    }
  }
  const running = service.running();
  console.log(service.status());
  if (running && await listening(port)) {
    console.log('Dashboard: http://localhost:' + port + ' — check Teams for sharing status.');
  }
}

module.exports = { main, watchLauncher, options, launcher, nativeLauncher, checkPort, platformFor };
