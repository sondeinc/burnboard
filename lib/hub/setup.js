'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { once } = require('node:events');
const { init, join } = require('../../scripts/hub');
const { serve, openHub } = require('./server');
const { start } = require('./spoke');
const { requireAccess } = require('./registry');

// Only the operator on the hub host gets connector controls. This server is
// separate from the network-facing hub and from any remote administrator.
async function host(dir) {
  if (!fs.existsSync(path.join(dir,'hub.json'))) init(dir, '127.0.0.1');
  const hub = serve(dir);
  const shutdown = require('../sharing-listener').trackConnections(hub);
  try {
    await once(hub, 'listening');
    const local = path.join(dir, 'operator');
    if (!fs.existsSync(path.join(local,'spoke.json'))) {
      const { devices, db } = openHub(dir);
      try {
        const ticket = devices.invite('@operator','hub-admin','admin',true);
        await join(local,ticket);
      } finally { db.close(); }
    }
    const spoke = start(local);
    spoke.setup = async command => {
      requireAccess((await spoke.status()).role === 'admin');
      return hub.tunnel.command(command);
    };
    const close = spoke.close;
    spoke.close = async () => {
      close();
      await shutdown();
    };
    return spoke;
  } catch (error) {
    await shutdown();
    throw error;
  }
}
module.exports = { host };
