const net = require('node:net');
const dgram = require('node:dgram');

function installNetworkGuard() {
  const connect = net.Socket.prototype.connect;
  const send = dgram.Socket.prototype.send;
  const stats = { allowed: 0, blocked: 0 };
  let httpPort;
  function block() {
    stats.blocked++;
    throw Object.assign(new Error('Offline fixture blocked a network connection'), {
      code: 'ERR_FIXTURE_NETWORK_BLOCKED',
    });
  }
  net.Socket.prototype.connect = function (...args) {
    const input = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = input && typeof input === 'object' ? input : { port: input, host: args[1] };
    if (!httpPort || options.path || options.host !== '127.0.0.1' || Number(options.port) !== httpPort) block();
    stats.allowed++;
    return connect.apply(this, args);
  };
  dgram.Socket.prototype.send = block;
  return {
    stats,
    allowHttp(port) { httpPort = port; },
    restore() {
      net.Socket.prototype.connect = connect;
      dgram.Socket.prototype.send = send;
    },
  };
}

module.exports = { installNetworkGuard };
