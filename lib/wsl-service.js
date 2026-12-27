'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function property(unit, key) {
  return execFileSync('systemctl', ['--user', 'show', unit, '-p', key, '--value'],
    { encoding: 'utf8' }).trim();
}

async function waitForStart(unit, port) {
  for (let i = 0; i < 40; i++) {
    if (property(unit, 'ActiveState') === 'active' && await listening(port)) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('Client failed to start. Check Windows Script Host, WSL and the user journal for ' + unit);
}

function schedule(config) {
  const script = fs.readFileSync(path.join(__dirname, '../scripts/wsl-service.ps1'), 'utf8');
  const data = Buffer.from(JSON.stringify(config)).toString('base64');
  const source = "$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" +
    data + "')) | ConvertFrom-Json\n" + script;
  const encoded = Buffer.from(source, 'utf16le').toString('base64');
  const result = spawnSync('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stdout.trim() || 'Windows Task Scheduler failed.');
  return result.stdout.trim();
}

async function main(args) {
  const { action, port } = options(args);
  const distro = process.env.WSL_DISTRO_NAME;
  if (!distro || process.platform !== 'linux') throw Error('Run this command inside WSL with systemd enabled.');
  const user = os.userInfo().username;
  const id = createHash('sha256').update(JSON.stringify([distro, user])).digest('hex').slice(0, 16);
  const unit = 'burnboard-wsl-' + port + '.service';
  const config = { action, name: 'Burnboard-WSL-' + id + '-' + port };
  if (action === 'install') {
    if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Hub sharing requires Node 24+.');
    if (property(unit, 'LoadState') !== 'not-found') throw Error(unit + ' already exists. Check service status.');
    await checkPort(port);
    config.launcher = launcher({ distro, user, unit, port, node: process.execPath,
      server: path.resolve(__dirname, '../server.js') });
  }
  const result = schedule(config);
  function stop() {
    if (property(unit, 'Transient') === 'yes') execFileSync('systemctl', ['--user', 'stop', unit]);
  }
  if (action === 'uninstall') {
    stop();
  } else if (action === 'install') {
    try {
      await waitForStart(unit, port);
    } catch (error) {
      schedule({ ...config, action: 'uninstall' });
      stop();
      throw error;
    }
  }
  console.log(result);
  if (action !== 'uninstall') {
    const state = property(unit, 'ActiveState');
    console.log('WSL service: ' + state);
    if (state === 'active') console.log('Dashboard: http://localhost:' + port + ' — check Teams for sharing status.');
  }
}

module.exports = { main, options, launcher, checkPort };
