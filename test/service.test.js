'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const { options, launcher, checkPort } = require('../lib/service');

test('service commands use the saved dashboard port and reject invalid arguments before startup', () => {
  assert.equal(options(['install']).port, 4317);
  assert.equal(options(['uninstall', '--port', '5000']).port, 5000);
  for (const args of [[], ['remove'], ['status', '--port'], ['install', '--port', '0'],
    ['install', '--port', '65536'], ['install', '--spoke', '/tmp']]) {
    assert.throws(() => options(args), /Usage/);
  }
  const cli = spawnSync(process.execPath, [require.resolve('../server'), 'service', 'bad'],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /Usage: burnboard service/);
});

test('Windows launcher runs WSL hidden, waits for systemd and returns its exit code', () => {
  const config = { distro: 'Ubuntu', user: 'alice', node: '/bin/node', port: 4317,
    unit: 'burnboard-wsl-4317.service', server: '/home/alice/My App/server.js' };
  let call, result;
  vm.runInNewContext(launcher(config), {
    ActiveXObject: function () {
      return { ExpandEnvironmentStrings: () => 'C:\\Windows', Run(...args) { call = args; return 7; } };
    },
    WScript: { Quit(code) { result = code; } },
  });
  assert.equal(result, 7);
  assert.deepEqual(call.slice(1), [0, true]);
  assert.ok(call[0].startsWith('"C:\\Windows\\System32\\wsl.exe" -d Ubuntu -u alice --cd / --exec /usr/bin/systemd-run --user --wait'));
  assert.ok(call[0].includes('--property=Restart=always'));
  assert.ok(call[0].endsWith('/bin/node "/home/alice/My App/server.js" --port 4317 --no-spin-check'));
  for (const server of ['/a/"bad', '/a/%PATH%', '/a/\nx']) {
    assert.throws(() => launcher({ ...config, server }), /Unsupported/);
  }
});

test('installer refuses to compete with an existing dashboard', async t => {
  const server = net.createServer();
  t.after(() => server.close());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await assert.rejects(checkPort(server.address().port), /busy/);
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { platformFor, nativeLauncher } = require('../lib/service');
const { unixService, linuxUnit } = require('../lib/unix-service');

test('selects the login manager for the current Node environment', () => {
  assert.equal(platformFor('win32', 'Ubuntu'), 'windows');
  assert.equal(platformFor('darwin'), 'mac');
  assert.equal(platformFor('linux', 'Ubuntu'), 'wsl');
  assert.equal(platformFor('linux', '', '6.1.0'), 'linux');
  assert.throws(() => platformFor('linux', '', 'microsoft-standard-WSL2'), /WSL/);
  assert.throws(() => platformFor('freebsd'), /Supported/);
});

test('native Windows waits for hidden Node directly and preserves spaces', () => {
  const args = ['C:\\Program Files\\node.exe', 'C:\\My App\\server.js', '--port', '4317'];
  let call;
  assert.throws(() => vm.runInNewContext(nativeLauncher(args), {
    ActiveXObject: function () { return { Run(...args) { call = args; return 9; } }; },
    WScript: { Sleep(ms) { assert.equal(ms, 10000); throw Error('retry'); } },
  }), /retry/);
  assert.deepEqual(call, [args.map(arg => '"' + arg + '"').join(' '), 0, true]);
  assert.throws(() => nativeLauncher(['C:\\%TEMP%\\server.js']), /Unsupported/);
});

test('Linux unit uses literal arguments without variable or specifier expansion', () => {
  const text = linuxUnit(['/node', '/My App/$USER %u "x".js']);
  assert.ok(text.includes('ExecStart=:"/node" "/My App/$USER %%u \\"x\\".js"'));
  assert.ok(text.includes('Restart=always'));
  assert.ok(text.includes('WantedBy=default.target'));
});

for (const platform of ['linux','mac']) {
  test(platform + ' installs, reports and removes only its own per-user registration', t => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'burnboard-service-'));
    t.after(() => fs.rmSync(home, { recursive:true, force:true }));
    const calls = [];
    let active = false;
    function run(cmd, ...args) {
      calls.push([cmd,...args]);
      if (args.includes('LoadState')) return 'not-found';
      if (args.includes('ActiveState')) return active ? 'active' : 'inactive';
      if (args.includes('enable') || args.includes('bootstrap')) active = true;
      if (args.includes('disable') || args.includes('bootout')) active = false;
      if (args.includes('print') && !active) throw Object.assign(Error('missing'), { status:113 });
      return 'state = running';
    }
    const service = unixService({ platform, port:4321, home, config:'', run, uid:501,
      args:['/node','/My & <App>/server.js','--port','4321'] });
    assert.match(service.status(), /not installed/);
    service.install();
    assert.ok(service.running());
    assert.throws(() => service.install(), /already exists/);
    if (platform === 'mac') {
      const plist = fs.readFileSync(service.file, 'utf8');
      assert.ok(plist.includes('<string>/My &amp; &lt;App&gt;/server.js</string>'));
      assert.ok(plist.includes('<key>KeepAlive</key><true/>'));
      assert.ok(calls.some(c => c[1] === 'bootstrap' && c[3] === service.file));
    } else assert.ok(calls.some(c => c.join(' ') === 'systemctl --user enable --now ' + service.name));
    service.uninstall();
    service.uninstall();
    assert.equal(active, false);
    assert.equal(fs.existsSync(service.file), false);
    fs.writeFileSync(service.file, 'unrelated');
    assert.throws(() => service.install(), /unrelated/);
    assert.throws(() => service.uninstall(), /unrelated/);
    assert.equal(fs.readFileSync(service.file, 'utf8'), 'unrelated');
  });
}
