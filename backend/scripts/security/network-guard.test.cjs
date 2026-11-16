const assert = require('node:assert/strict');
const net = require('node:net');
const dgram = require('node:dgram');
const test = require('node:test');
const { installNetworkGuard } = require('./fixtures/network-guard.cjs');

test('fixture guard blocks external, collector, Unix and UDP connections before transport I/O', () => {
  const originalConnect = net.Socket.prototype.connect;
  const originalSend = dgram.Socket.prototype.send;
  let delegated = 0;
  // Kể cả guard bị hỏng, phép thử âm không được chạm mạng thật.
  net.Socket.prototype.connect = dgram.Socket.prototype.send = () => {
    delegated++;
    throw new Error('Unprotected transport reached');
  };
  const guard = installNetworkGuard();
  const socket = new net.Socket();
  try {
    guard.allowHttp(45678);
    for (const options of [
      { host: '127.0.0.1', port: 4318 },
      { host: 'localhost', port: 4317 },
      { host: 'collector.invalid', port: 45678 },
      { path: '/tmp/otel-fixture-socket' },
    ]) {
      assert.throws(() => socket.connect(options), { code: 'ERR_FIXTURE_NETWORK_BLOCKED' });
    }
    assert.throws(() => dgram.Socket.prototype.send.call({}, Buffer.from('fixture')), {
      code: 'ERR_FIXTURE_NETWORK_BLOCKED',
    });
    assert.equal(delegated, 0);
    assert.deepEqual(guard.stats, { allowed: 0, blocked: 5 });
  } finally {
    guard.restore();
    net.Socket.prototype.connect = originalConnect;
    dgram.Socket.prototype.send = originalSend;
    socket.destroy();
  }
});

test('fixture guard delegates only its HTTP endpoint, including normalized Node arguments', () => {
  const originalConnect = net.Socket.prototype.connect;
  const accepted = [];
  net.Socket.prototype.connect = function (...args) { accepted.push(args); return this; };
  const guard = installNetworkGuard();
  const socket = new net.Socket();
  try {
    assert.throws(() => socket.connect({ host: '127.0.0.1', port: 45678 }), {
      code: 'ERR_FIXTURE_NETWORK_BLOCKED',
    });
    guard.allowHttp(45678);
    const direct = { host: '127.0.0.1', port: 45678 };
    const normalized = [{ host: '127.0.0.1', port: '45678' }];
    assert.equal(socket.connect(direct), socket);
    assert.equal(socket.connect(normalized), socket);
    assert.deepEqual(accepted, [[direct], [normalized]]);
    guard.allowHttp(undefined);
    assert.throws(() => socket.connect(direct), { code: 'ERR_FIXTURE_NETWORK_BLOCKED' });
    assert.deepEqual(guard.stats, { allowed: 2, blocked: 2 });
  } finally {
    guard.restore();
    net.Socket.prototype.connect = originalConnect;
    socket.destroy();
  }
});
