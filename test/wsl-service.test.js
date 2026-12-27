'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const { options, launcher, checkPort } = require('../lib/wsl-service');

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
