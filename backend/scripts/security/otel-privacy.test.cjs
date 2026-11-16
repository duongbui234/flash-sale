const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const test = require('node:test');

let snapshot;
function runFixture(args = []) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('OTEL_')));
  return spawnSync(process.execPath, [...args, join(__dirname, 'fixtures/otel-privacy.cjs')], {
    encoding: 'utf8', timeout: 15000,
    env: {
      ...env, NODE_ENV: 'test', NODE_OPTIONS: '', OTEL_DEV_TRACES: '0',
      OTEL_NODE_ENABLED_INSTRUMENTATIONS: 'http,pg,amqplib',
      OTEL_METRICS_EXPORTER: 'none', OTEL_LOGS_EXPORTER: 'none',
    },
  });
}
test.before(() => {
  const result = runFixture();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const marker = result.stdout.split('\n').find((line) => line.startsWith('OTEL_PRIVACY_RESULT '));
  assert.ok(marker, 'offline instrumentation fixture must return captured spans');
  snapshot = JSON.parse(marker.slice('OTEL_PRIVACY_RESULT '.length));
});

test('fixture uses only its HTTP connection through SDK shutdown', () => {
  assert.equal(snapshot.network.blocked, 0);
  assert.ok(snapshot.network.allowed > 0);
});

test('a swallowed network attempt after the snapshot still fails the child', () => {
  const result = runFixture(['--require', join(__dirname, 'fixtures/late-network-probe.cjs')]);
  assert.ok(result.stdout.includes('OTEL_PRIVACY_RESULT '), result.stdout + result.stderr);
  assert.equal(result.status, 1, result.stdout + result.stderr);
});

for (const [label, kindKey] of [['incoming', 'serverKind'], ['outgoing', 'clientKind']]) {
  test(label + ' spans redact payment/token queries and retain safe query values', () => {
    const span = snapshot.spans.find((candidate) => candidate.kind === snapshot[kindKey]);
    assert.ok(span, label + ' HTTP span must be exported');
    const serialized = JSON.stringify(span.attributes);
    for (const value of [
      'hash-sentinel', 'token-sentinel', 'access-sentinel', 'sig-sentinel', 'signature-sentinel',
      'keyid-sentinel', 'google-sentinel', 'amazon-sentinel', 'credential-sentinel', 'session-sentinel',
    ]) {
      assert.ok(!serialized.includes(value), label + ' span leaked ' + value);
    }
    assert.ok(serialized.includes('safe=visible'), 'safe query remains observable');
  });
}

test('PostgreSQL client/pool telemetry does not expose the connection username', () => {
  for (const attributes of snapshot.pgAttributes) {
    assert.ok(!Object.hasOwn(attributes, 'db.user'));
    assert.ok(!JSON.stringify(attributes).includes('privacy_db_account'));
  }
});

test('HTTP context survives actual AMQP publish without a broker', () => {
  assert.equal(snapshot.response.serverTraceId, '11111111111111111111111111111111');
  assert.match(snapshot.response.headers.traceparent, /^00-11111111111111111111111111111111-[0-9a-f]{16}-01$/);
  assert.equal(snapshot.response.headers.fixture, 'preserved');
  assert.ok(snapshot.spans.every((span) => span.traceId === '11111111111111111111111111111111'));
});

test('Winston Elasticsearch transport retains its public API without the optional APM agent', () => {
  assert.equal(typeof require('winston-elasticsearch').ElasticsearchTransport, 'function');
});
