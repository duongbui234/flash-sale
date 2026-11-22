const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync, fork } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const repo = path.resolve(__dirname, '../../..');
const fromBackend = createRequire(path.join(repo, 'backend/package.json'));
const fromFrontend = createRequire(path.join(repo, 'frontend/package.json'));
const { createClient } = fromBackend('redis');
const { JwtService } = fromBackend('@nestjs/jwt');
const { io } = fromFrontend('socket.io-client');
const artifactDir = process.argv[2];
const containerName = process.argv[3];
assert(artifactDir && /^flash-sale-realtime-socketio-redis-ci\.[a-zA-Z0-9]+$/.test(containerName), 'Run via test:int:realtime');
const result = { limits: { deadlineMs: 120000, watchdogSeconds: 150, retries: 0 }, startedAt: new Date().toISOString(), gates: [], cases: [], resources: {}, cleanup: {} };
const workers = [];
const clients = [];
let containerId;
let control;
let requestId = 0;
let deadline;
const save = () => fs.writeFileSync(path.join(artifactDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
function gate(name, detail) {
  result.gates.push({ name, pass: true, detail });
  console.log(JSON.stringify({ gate: name, pass: true, detail }));
  save();
}
function docker(args) {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 10000 }).trim();
}
async function until(check, label, timeout = 5000) {
  const expires = Date.now() + timeout;
  while (Date.now() < expires) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error(`Readiness timeout: ${label}`);
}
function request(worker, command, data = {}) {
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`IPC timeout: ${command}`)), 10000);
    const listener = (message) => {
      if (message.id === id) finish(message.error ? new Error(message.error) : null, message.value);
    };
    function finish(error, value) {
      clearTimeout(timer);
      worker.child.off('message', listener);
      error ? reject(error) : resolve(value);
    }
    worker.child.on('message', listener);
    worker.child.send({ id, command, ...data }, (error) => { if (error) finish(error); });
  });
}
async function startWorker(name, env) {
  const out = fs.openSync(path.join(artifactDir, `worker-${name}.log`), 'a');
  const child = fork(path.join(__dirname, 'worker.cjs'), [], {
    cwd: path.join(repo, 'backend'), env: { ...process.env, ...env, NODE_ENV: 'test' },
    execArgv: [], stdio: ['ignore', out, out, 'ipc'],
  });
  fs.closeSync(out);
  const worker = { name, child };
  workers.push(worker);
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Worker startup timeout')), 10000);
    const onMessage = (message) => {
      if (message.ready) finish(null, message);
      else if (message.startupError) finish(new Error(message.startupError));
    };
    const onExit = (code) => finish(new Error(`Worker ${name} exited during startup: ${code}`));
    function finish(error, value) {
      clearTimeout(timer);
      child.off('message', onMessage);
      child.off('exit', onExit);
      error ? reject(error) : resolve(value);
    }
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.once('error', (error) => finish(error));
  });
  Object.assign(worker, ready);
  result.resources[name] = { pid: ready.pid, port: ready.port };
  return worker;
}
async function connect(label, worker, token, userId) {
  const socket = io(`http://127.0.0.1:${worker.port}/flash-sale`, {
    auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true, autoConnect: false,
  });
  const client = { label, worker: worker.name, userId, socket, received: [] };
  clients.push(client);
  for (const event of ['checkout_ready', 'order_result']) {
    socket.on(event, (payload) => {
      const delivery = { label, worker: worker.name, event, payload, receivedAt: new Date().toISOString() };
      client.received.push(delivery);
      fs.appendFileSync(path.join(artifactDir, 'deliveries.jsonl'), JSON.stringify(delivery) + '\n');
    });
  }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Client connect timeout: ${label}`)), 5000);
    socket.once('connect', () => { clearTimeout(timer); resolve(); });
    socket.once('connect_error', (error) => { clearTimeout(timer); reject(error); });
    socket.connect();
  });
  await until(async () => {
    const state = await request(worker, 'snapshot');
    return state.rooms.some(([room, ids]) => room === `user:${userId}` && ids.includes(socket.id));
  }, `${label} authenticated room`);
  return client;
}
async function scenario(name, worker, userId, event, expectedLabels) {
  const marker = randomUUID();
  const payload = event === 'checkout_ready'
    ? { campaignId: marker, expiresInSeconds: 300, message: name }
    : { campaignId: marker, status: 'success', orderId: randomUUID(), message: name };
  const baseline = new Map(clients.map((client) => [client.label, client.received.length]));
  await request(worker, 'emit', { userId, event, payload });
  await until(() => expectedLabels.every((label) => clients.find((client) => client.label === label).received.some(
    (item) => item.payload.campaignId === marker)), name);
  await delay(300);
  const observations = clients.map((client) => {
    const received = client.received.slice(baseline.get(client.label));
    assert.equal(received.length, expectedLabels.includes(client.label) ? 1 : 0, `${name}: ${client.label} delivery count`);
    for (const item of received) {
      assert.equal(item.event, event);
      assert.deepEqual(item.payload, payload);
    }
    return { label: client.label, worker: client.worker, deliveries: received.length };
  });
  result.cases.push({ name, pass: true, emitter: worker.name, event, marker, expectedLabels, observations });
  gate(name, observations);
}
async function cleanup() {
  const errors = [];
  for (const client of clients) client.socket.disconnect();
  for (const worker of workers) {
    try {
      if (worker.child.exitCode === null && worker.child.signalCode === null) {
        const exited = new Promise((resolve) => worker.child.once('exit', resolve));
        await request(worker, 'stop');
        await Promise.race([exited, delay(3000).then(() => { throw new Error('Worker stop timeout'); })]);
      }
      assert.equal(worker.child.exitCode, 0);
    } catch (error) {
      errors.push(`${worker.name}: ${error.message}`);
      worker.child.kill('SIGKILL');
    }
  }
  if (control?.isOpen) await control.quit().catch((error) => errors.push(error.message));
  result.cleanup = { pass: errors.length === 0, workerPids: workers.map((worker) => worker.pid || worker.child.pid), errors };
  assert.equal(errors.length, 0, 'Cleanup failed');
}
async function main() {
  deadline = setTimeout(() => {
    result.deadlineExceeded = true;
    for (const worker of workers) worker.child.kill('SIGKILL');
    result.pass = false;
    result.failure = { message: '120-second integration deadline exceeded' };
    save();
    process.exit(124);
  }, 120000);
  const image = JSON.parse(docker(['image', 'inspect', 'redis:7-alpine']))[0];
  result.resources.redisImage = { id: image.Id, repoDigests: image.RepoDigests };
  gate('preflight', { node: process.version, imageId: image.Id });
  const redisPassword = randomBytes(24).toString('hex');
  const jwtSecret = randomBytes(32).toString('hex');
  containerId = docker(['run', '-d', '--name', containerName, '--label', `flash-sale.realtime-test=${containerName}`, '--pull', 'never', '--network', 'bridge',
    '-p', '127.0.0.1::6379', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '128m', '--cpus', '0.5', '--pids-limit', '64', '--user', 'redis',
    '--tmpfs', '/data:rw,noexec,nosuid,size=16m', '--env', `REDISCLI_AUTH=${redisPassword}`,
    '--health-cmd', 'redis-cli ping', '--health-interval', '1s', '--health-timeout', '1s', '--health-retries', '1',
    '--entrypoint', 'redis-server', image.Id,
    '--save', '', '--appendonly', 'no', '--requirepass', redisPassword, '--maxmemory', '64mb']);
  fs.writeFileSync(path.join(artifactDir, 'container-id.txt'), containerId + '\n');
  await until(() => docker(['inspect', '--format', '{{.State.Health.Status}}', containerId]) === 'healthy', 'dedicated Redis health', 10000);
  const inspect = JSON.parse(docker(['inspect', containerId]))[0];
  const binding = inspect.NetworkSettings.Ports['6379/tcp'];
  assert.equal(binding.length, 1);
  assert.equal(binding[0].HostIp, '127.0.0.1');
  assert.equal(inspect.Mounts.filter((mount) => mount.Type !== 'tmpfs').length, 0);
  const redisPort = Number(binding[0].HostPort);
  result.resources.redis = { containerId, host: '127.0.0.1', port: redisPort, mounts: inspect.Mounts, persistence: false };
  control = createClient({ password: redisPassword, socket: { host: '127.0.0.1', port: redisPort, reconnectStrategy: false, connectTimeout: 5000 } });
  control.on('error', (error) => { result.redisError = error.message; });
  await control.connect();
  assert.equal(await control.ping(), 'PONG');
  assert.equal(await control.dbSize(), 0);
  const info = await control.info('server');
  result.resources.redis.version = /^redis_version:(.*)$/m.exec(info)[1].trim();
  gate('dedicated-redis-ready', result.resources.redis);
  const env = { SMOKE_REDIS_PORT: String(redisPort), SMOKE_REDIS_PASSWORD: redisPassword, SMOKE_JWT_SECRET: jwtSecret };
  const a = await startWorker('A', env);
  const b = await startWorker('B', env);
  assert.notEqual(a.pid, b.pid);
  assert.notEqual(a.port, b.port);
  await until(async () => (await request(a, 'snapshot')).serverCount === 2 && (await request(b, 'snapshot')).serverCount === 2, 'two Redis subscriptions');
  gate('two-independent-instances-ready', { A: result.resources.A, B: result.resources.B, serverCount: 2 });
  const jwt = new JwtService({ secret: jwtSecret });
  const buyer = randomUUID();
  const other = randomUUID();
  const buyerToken = jwt.sign({ sub: buyer, sid: `sid-${buyer}`, tokenType: 'access' }, { expiresIn: '2m' });
  const otherToken = jwt.sign({ sub: other, sid: `sid-${other}`, tokenType: 'access' }, { expiresIn: '2m' });
  await connect('buyer-B1', b, buyerToken, buyer);
  await connect('buyer-B2', b, buyerToken, buyer);
  await connect('other-A', a, otherToken, other);
  await connect('other-B', b, otherToken, other);
  const remoteState = { A: await request(a, 'snapshot'), B: await request(b, 'snapshot') };
  assert(!remoteState.A.rooms.some(([room]) => room === `user:${buyer}`));
  assert.equal(remoteState.B.rooms.find(([room]) => room === `user:${buyer}`)[1].length, 2);
  fs.writeFileSync(path.join(artifactDir, 'remote-only-rooms.json'), JSON.stringify(remoteState, null, 2) + '\n');
  gate('remote-only-room-membership', { buyerTabsOnA: 0, buyerTabsOnB: 2, otherUserTabs: 2 });
  await scenario('remote-only-checkout', a, buyer, 'checkout_ready', ['buyer-B1', 'buyer-B2']);
  await scenario('remote-only-order-result', a, buyer, 'order_result', ['buyer-B1', 'buyer-B2']);
  await connect('buyer-A', a, buyerToken, buyer);
  await scenario('multi-tab-A-to-cluster', a, buyer, 'checkout_ready', ['buyer-A', 'buyer-B1', 'buyer-B2']);
  await scenario('multi-tab-B-to-cluster', b, buyer, 'order_result', ['buyer-A', 'buyer-B1', 'buyer-B2']);
  await scenario('other-user-isolation', b, other, 'checkout_ready', ['other-A', 'other-B']);
  assert.equal(clients.reduce((sum, client) => sum + client.received.length, 0), 12);
  assert.equal(await control.dbSize(), 0);
  assert(!result.redisError, result.redisError);
  gate('delivery-and-data-integrity', { expectedDeliveries: 12, actualDeliveries: 12, databaseKeys: 0, observationWindowMsPerCase: 300 });
  await cleanup();
  gate('owned-resources-cleaned', result.cleanup);
  result.pass = true;
}
main().catch(async (error) => {
  result.pass = false;
  result.failure = { message: error.message, stack: error.stack };
  console.error(error.stack);
  try { await cleanup(); } catch (cleanupError) { result.cleanupFailure = cleanupError.message; }
  process.exitCode = 1;
}).finally(() => {
  clearTimeout(deadline);
  result.finishedAt = new Date().toISOString();
  save();
});
