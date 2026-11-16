import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { ConfigService } from '@nestjs/config';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import type { Server, ServerOptions } from 'socket.io';

// ============================================================================
// RedisIoAdapter — bridge Socket.IO sang Redis Pub/Sub.
//
// Khi deploy nhiều instance NestJS (Kubernetes pods, PM2 cluster), mỗi instance
// có Socket.IO server riêng. User A connect pod 1, user B connect pod 2 — nếu
// service ở pod 1 muốn push tới user B thì phải qua kênh trung gian.
//
// Redis Pub/Sub đảm nhiệm broadcast giữa pods:
//   pod1.emit("stock_update") → Redis PUBLISH → pod2 SUBSCRIBE → push xuống user B
//
// Lưu ý: pubClient + subClient PHẢI là 2 connection riêng (không reuse RedisService
// client) — Socket.IO adapter cần gọi pSubscribe (blocking), ioredis client của
// app đang dùng cho lệnh thường sẽ bị stuck nếu chia sẻ.
// ============================================================================

type AdapterFn = ReturnType<typeof createAdapter>;

export class RedisIoAdapter extends IoAdapter {
    protected readonly logger = new Logger(RedisIoAdapter.name);
    private adapterConstructor?: AdapterFn;

    constructor(app: INestApplicationContext) {
        super(app);
        this.app = app;
    }

    private readonly app: INestApplicationContext;

    /**
     * Kết nối 2 Redis client (pub + sub) cho Socket.IO adapter.
     *
     * Tại sao 2 client riêng (không reuse `RedisService`)? Vì adapter cần `pSubscribe`
     * (pattern subscribe — blocking mode). Connection nào subscribe rồi không dùng cho
     * lệnh thường được nữa. Nếu chia sẻ với app → mọi `redis.get/set` của app sẽ stuck.
     *
     * Tại sao dùng `node-redis@4` thay vì ioredis? `@socket.io/redis-adapter` được test
     * chuẩn với node-redis. ioredis cũng work nhưng phải tweak interface — không đáng.
     *
     * Phải gọi TRƯỚC `app.useWebSocketAdapter()` trong main.ts.
     */
    async connectToRedis(): Promise<void> {
        const config = this.app.get(ConfigService);
        const host = config.getOrThrow<string>('REDIS_HOST');
        const port = config.getOrThrow<number>('REDIS_PORT');
        const password = config.get<string>('REDIS_PASSWORD') || undefined;

        const url = `redis://${password ? `:${password}@` : ''}${host}:${port}`;
        const pubClient = createClient({ url });
        const subClient = pubClient.duplicate();

        pubClient.on('error', (err: Error) => this.logger.error(`Redis pubClient error: ${err.message}`));
        subClient.on('error', (err: Error) => this.logger.error(`Redis subClient error: ${err.message}`));

        await Promise.all([pubClient.connect(), subClient.connect()]);

        this.adapterConstructor = createAdapter(pubClient, subClient);
        this.logger.log(`Redis Socket.IO adapter connected → ${host}:${port}`);
    }

    /**
     * Override `IoAdapter.createIOServer` — chèn CORS từ env + gắn Redis adapter constructor.
     *
     * NestJS gọi method này khi gateway (vd `FlashSaleGateway`) khởi tạo. Trả về Socket.IO
     * `Server` instance đã config xong.
     *
     * @param port - Port thường khớp HTTP server (Nest dùng chung)
     * @param options - Optional Socket.IO ServerOptions từ `@WebSocketGateway` decorator
     * @returns Socket.IO Server với adapter cluster-aware
     */
    createIOServer(port: number | undefined, options?: ServerOptions): Server {
        // Tự cấu hình CORS qua FRONTEND_URL — đồng bộ với main.ts express CORS.
        const config = this.app.get(ConfigService);
        const frontendUrl = config.getOrThrow<string>('FRONTEND_URL');

        const server = super.createIOServer(port, {
            ...options,
            cors: {
                origin: frontendUrl,
                credentials: true,
            },
        }) as Server;

        if (this.adapterConstructor) {
            server.adapter(this.adapterConstructor);
        }
        return server;
    }
}
