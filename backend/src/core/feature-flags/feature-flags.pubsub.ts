import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { AppConfig } from '@config/app.config';
import { RedisService } from '../cache/redis.service';
import type { InvalidationMessage } from './types';

type InvalidationHandler = (msg: InvalidationMessage) => void | Promise<void>;

@Injectable()
export class FeatureFlagsPubSub implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(FeatureFlagsPubSub.name);
    private subscriber!: Redis;
    private readonly channel: string;
    private readonly handlers: Set<InvalidationHandler> = new Set();
    private readonly reconnectHandlers: Set<() => void> = new Set();

    constructor(
        private readonly redisService: RedisService,
        private readonly configService: ConfigService<AppConfig>,
    ) {
        this.channel = process.env.FEATURE_FLAGS_PUBSUB_CHANNEL ?? 'feature-flags:invalidate';
    }

    async onModuleInit() {
        // Dedicated subscriber connection — ioredis SUBSCRIBE blocks the connection.
        this.subscriber = new Redis({
            host: this.configService.getOrThrow('redis.host', { infer: true }),
            port: this.configService.getOrThrow('redis.port', { infer: true }),
            password: this.configService.get('redis.password', { infer: true }),
        });

        await this.subscriber.subscribe(this.channel);
        // 'ready' sau lần subscribe đầu = kết nối đã đứt rồi nối lại (ioredis tự subscribe lại).
        // Pub/Sub không lưu tin, nên mọi tin báo hủy trong lúc đứt đã mất → báo cho cache tự dọn.
        this.subscriber.on('ready', () => this.notifyReconnect());
        this.subscriber.on('message', (ch, raw) => {
            if (ch !== this.channel) return;
            try {
                const msg = JSON.parse(raw) as InvalidationMessage;
                for (const h of this.handlers) {
                    Promise.resolve(h(msg)).catch((err) =>
                        this.logger.error(`Handler error for ${msg.flagName}: ${String(err)}`),
                    );
                }
            } catch (err) {
                this.logger.error(`Invalid invalidation payload: ${raw} — ${String(err)}`);
            }
        });

        this.logger.log(`Subscribed to channel "${this.channel}"`);
    }

    async onModuleDestroy() {
        if (this.subscriber) {
            await this.subscriber.unsubscribe(this.channel).catch(() => undefined);
            await this.subscriber.quit().catch(() => undefined);
        }
    }

    /** Register a handler called when an invalidation message arrives. */
    onInvalidation(handler: InvalidationHandler): void {
        this.handlers.add(handler);
    }

    /** Register a handler called after the subscriber reconnects (messages may have been missed). */
    onReconnect(handler: () => void): void {
        this.reconnectHandlers.add(handler);
    }

    private notifyReconnect(): void {
        for (const h of this.reconnectHandlers) {
            try {
                h();
            } catch (err) {
                this.logger.error(`Reconnect handler error: ${String(err)}`);
            }
        }
    }

    /** Publish invalidation to all instances. */
    async publish(message: InvalidationMessage): Promise<void> {
        const client = this.redisService.getClient();
        await client.publish(this.channel, JSON.stringify(message));
    }
}
