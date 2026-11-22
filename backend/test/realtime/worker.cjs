const path = require('node:path');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '../../..');
const fromBackend = createRequire(path.join(repo, 'backend/package.json'));
fromBackend('ts-node').register({ project: path.join(repo, 'backend/tsconfig.json'), transpileOnly: true });
const { Module } = fromBackend('@nestjs/common');
const { NestFactory } = fromBackend('@nestjs/core');
const { ConfigService } = fromBackend('@nestjs/config');
const { JwtModule } = fromBackend('@nestjs/jwt');
const { FlashSaleGateway } = fromBackend(path.join(repo, 'backend/src/modules/flash-sale/realtime/flash-sale.gateway.ts'));
const { RedisIoAdapter } = fromBackend(path.join(repo, 'backend/src/core/realtime/redis-io-adapter.ts'));
const { SocketAuthService } = fromBackend(path.join(repo, 'backend/src/core/realtime/socket-auth.service.ts'));
const { RealtimeSessionRegistry } = fromBackend(path.join(repo, 'backend/src/core/realtime/realtime-session.registry.ts'));
const { RedisService } = fromBackend(path.join(repo, 'backend/src/core/cache/redis.service.ts'));

let app;
let gateway;
let redisClients = [];
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  if (app) await app.close();
  await Promise.all(redisClients.filter((client) => client.isOpen).map((client) => client.quit()));
}

process.on('message', async ({ id, command, userId, event, payload }) => {
  try {
    let value;
    if (command === 'snapshot') {
      value = {
        pid: process.pid,
        socketIds: [...gateway.server.sockets.keys()],
        rooms: [...gateway.server.adapter.rooms].map(([room, sockets]) => [room, [...sockets]]),
        serverCount: await gateway.server.adapter.serverCount(),
      };
    } else if (command === 'emit') {
      if (event === 'checkout_ready') gateway.notifyCheckoutReady(userId, payload);
      else if (event === 'order_result') gateway.notifyOrderResult(userId, payload);
      else throw new Error('Unsupported smoke event');
      value = { event, userId };
    } else if (command === 'stop') {
      await stop();
      process.send({ id, value: { stopped: true } }, () => process.exit(0));
      return;
    } else throw new Error('Unsupported smoke command');
    process.send({ id, value });
  } catch (error) {
    process.send({ id, error: error.message });
  }
});
process.once('disconnect', () => stop().finally(() => process.exit(0)));
process.once('SIGTERM', () => stop().finally(() => process.exit(0)));

(async () => {
  const config = new ConfigService({
    JWT_SECRET: process.env.SMOKE_JWT_SECRET,
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: Number(process.env.SMOKE_REDIS_PORT),
    REDIS_PASSWORD: process.env.SMOKE_REDIS_PASSWORD,
    FRONTEND_URL: 'http://127.0.0.1',
  });
  class SmokeModule {}
  Module({
    imports: [JwtModule.register({ secret: process.env.SMOKE_JWT_SECRET })],
    providers: [
      FlashSaleGateway,
      SocketAuthService,
      RealtimeSessionRegistry,
      { provide: ConfigService, useValue: config },
      // Phiên `session:*` coi như còn sống, không ghi key nào vào Redis của bài test.
      { provide: RedisService, useValue: { getClient: () => ({ get: async (key) => (key.startsWith('session:') ? '{}' : null) }) } },
    ],
  })(SmokeModule);
  app = await NestFactory.create(SmokeModule, { logger: false });
  const adapter = new RedisIoAdapter(app);
  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);
  await app.listen(0, '127.0.0.1');
  gateway = app.get(FlashSaleGateway);
  redisClients = [gateway.server.adapter.pubClient, gateway.server.adapter.subClient];
  process.send({ ready: true, pid: process.pid, port: app.getHttpServer().address().port });
})().catch((error) => {
  process.send({ startupError: error.message }, () => process.exit(1));
});
