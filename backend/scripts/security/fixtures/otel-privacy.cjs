const guard = require('./network-guard.cjs').installNetworkGuard();
// Guard tồn tại đến lúc child thoát, kể cả SDK nuốt lỗi export sau shutdown.
process.once('exit', () => { if (guard.stats.blocked > 0) process.exitCode = 1; });
const { readFileSync } = require('node:fs');
const { dirname, resolve, join } = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { NodeSDK } = require('@opentelemetry/sdk-node');
const { InMemorySpanExporter, SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base');
const api = require('@opentelemetry/api');

async function run() {
  const exporter = new InMemorySpanExporter();
  const processor = new SimpleSpanProcessor(exporter);
  let sdk;
  class OfflineSDK extends NodeSDK {
    constructor(options) {
      // Giữ instrumentation thật; chỉ thay đích export và tắt dò metadata cloud.
      super({
        ...options, autoDetectResources: false, spanProcessors: [processor], traceExporter: exporter,
        metricReaders: [], logRecordProcessors: [],
      });
      sdk = this;
    }
  }
  const filename = resolve(__dirname, '../../../src/observability/tracing.ts');
  const source = new Module(filename, module);
  source.filename = filename;
  source.paths = Module._nodeModulePaths(dirname(filename));
  const realRequire = Module.createRequire(filename);
  source.require = (name) => name === '@opentelemetry/sdk-node'
    ? { NodeSDK: OfflineSDK }
    : realRequire(name);
  source._compile(ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);

  // HTTP chỉ tới server của fixture; AMQP thay đúng lớp gửi frame, không mở broker.
  const http = require('node:http');
  require('amqplib');
  const { Channel } = require(join(dirname(require.resolve('amqplib')), 'lib/channel_model.js'));
  let sentHeaders;
  const channel = new Channel({
    sendMessage(_channel, _method, _fields, _propertiesType, properties) {
      // amqplib đặt headers trên prototype; encoder thật cũng duyệt for-in.
      sentHeaders = {};
      for (const name in properties.headers) sentHeaders[name] = properties.headers[name];
      return true;
    },
  });
  const server = http.createServer((_request, response) => {
    channel.publish('privacy.events', 'check', Buffer.from('fixture'), { headers: { fixture: 'preserved' } });
    response.end(JSON.stringify({
      serverTraceId: api.trace.getSpan(api.context.active())?.spanContext().traceId,
      headers: sentHeaders,
    }));
  });
  try {
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', done);
    });
    guard.allowHttp(server.address().port);
    const parent = api.trace.setSpanContext(api.ROOT_CONTEXT, {
      traceId: '11111111111111111111111111111111',
      spanId: '2222222222222222',
      traceFlags: api.TraceFlags.SAMPLED,
      isRemote: true,
    });
    const query = new URLSearchParams({
      vnp_SecureHash: 'hash-sentinel', token: 'token-sentinel', access_token: 'access-sentinel',
      sig: 'sig-sentinel', Signature: 'signature-sentinel', AWSAccessKeyId: 'keyid-sentinel',
      'X-Goog-Signature': 'google-sentinel', 'X-Amz-Signature': 'amazon-sentinel',
      'X-Amz-Credential': 'credential-sentinel', 'X-Amz-Security-Token': 'session-sentinel', safe: 'visible',
    });
    const response = await api.context.with(parent, () => new Promise((done, reject) => {
      http.get({
        hostname: '127.0.0.1',
        port: server.address().port,
        headers: { Connection: 'close' },
        path: '/privacy?' + query.toString(),
      }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (part) => { body += part; });
        res.on('end', () => done(JSON.parse(body)));
        res.on('error', reject);
      }).on('error', reject);
    }));
    await processor.forceFlush();
    const spans = exporter.getFinishedSpans().map((span) => ({
      kind: span.kind,
      attributes: span.attributes,
      traceId: span.spanContext().traceId,
    }));
    const autoPath = require.resolve('@opentelemetry/auto-instrumentations-node');
    const pgPath = require.resolve('@opentelemetry/instrumentation-pg', { paths: [autoPath] });
    const pg = require(join(dirname(pgPath), 'utils.js'));
    const params = { user: 'privacy_db_account', database: 'privacy_test', host: 'database.invalid', port: 5432 };
    // Cả đường client/pool thật của instrumentation, không mở kết nối database.
    const pgAttributes = [
      pg.getSemanticAttributesFromConnection(params, 3),
      pg.getSemanticAttributesFromPoolConnection(params, 3),
    ];
    return { response, spans, pgAttributes, network: guard.stats, serverKind: api.SpanKind.SERVER, clientKind: api.SpanKind.CLIENT };
  } finally {
    await new Promise((done) => server.close(done));
    guard.allowHttp(undefined);
    await sdk.shutdown();
  }
}

run().then((result) => {
  console.log('OTEL_PRIVACY_RESULT ' + JSON.stringify(result));
}, (error) => {
  console.error(error);
  process.exitCode = 1;
});
