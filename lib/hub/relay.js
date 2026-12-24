'use strict';

const http = require('node:http');
const { Duplex, Transform } = require('node:stream');
const https = require('node:https');
const tls = require('node:tls');
const { WebSocket, WebSocketServer, createWebSocketStream } = require('ws');

const route = '/burnboard/v1';
const limits = { maxPayload: 2 * 1024 * 1024, perMessageDeflate:false };

function hostname(value) {
  if (typeof value !== 'string' || value.length > 253 ||
      !/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(value) ||
      value.split('.').some(s => !s || s.length > 63 || s.startsWith('-') || s.endsWith('-')))
    throw Error('Enter a valid DNS hostname.');
  return value;
}

// TLS may coalesce a whole compressed backfill into one stream write.
// Keep WebSocket messages small in both directions, including before login.
function channel(ws) {
  const transport = createWebSocketStream(ws);
  const size = 256 * 1024;
  const chunks = new Transform({
    transform(bytes, encoding, done) {
      for (let i = 0; i < bytes.length; i += size) this.push(bytes.subarray(i,i+size));
      done();
    },
  });
  chunks.pipe(transport);
  return Duplex.from({ readable:transport, writable:chunks });
}

// Cloudflare handles the outer WebSocket. The bytes inside it go directly
// into the hub's TLS listener. No hostname, port or identity comes from HTTP.
function relay(hub) {
  const server = http.createServer({ headersTimeout:10000, requestTimeout:10000 }, (req,res) => {
    res.writeHead(404, { Connection:'close' }).end();
  });
  const sockets = new WebSocketServer({ noServer:true, ...limits });
  server.maxConnections = 128;
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== route || req.headers.origin || sockets.clients.size >= 100) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, ws => {
      const stream = channel(ws);
      const timeout = setTimeout(() => ws.terminate(), 60000);
      ws.once('close', () => clearTimeout(timeout));
      stream.on('error', () => stream.destroy());
      hub.emit('connection', stream);
    });
  });
  server.shutdown = () => {
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    server.close();
    server.closeAllConnections();
  };
  return server;
}

// A separate connection per request preserves the hub's normal recheck on
// revocation. The outer transport never receives a workstation private key.
function tunnelAgent(name, connect = url => new WebSocket(url, {
  ...limits, handshakeTimeout:8000, followRedirects:false, rejectUnauthorized:true,
})) {
  const url = 'wss://' + hostname(name) + route;
  const agent = new https.Agent({ keepAlive:false, maxCachedSessions:0 });
  agent.createConnection = (options, done) => {
    const ws = connect(url);
    const fail = error => done(error);
    ws.once('error', fail);
    ws.once('open', () => {
      ws.off('error', fail);
      const stream = channel(ws);
      const socket = tls.connect({ ...options, socket:stream });
      stream.on('error', error => socket.destroy(error));
      socket.once('close', () => stream.destroy());
      done(null, socket);
    });
  };
  return agent;
}
module.exports = { relay, tunnelAgent, hostname, route };
