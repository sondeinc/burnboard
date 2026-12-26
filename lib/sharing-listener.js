'use strict';

// closeAllConnections alone misses clients still negotiating TLS. Track the
// underlying sockets, including streams handed to the hub by the tunnel.
function trackConnections(server) {
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  return () => new Promise(resolve => {
    server.close(resolve);
    for (const socket of sockets) socket.destroy();
  });
}
module.exports = { trackConnections };
