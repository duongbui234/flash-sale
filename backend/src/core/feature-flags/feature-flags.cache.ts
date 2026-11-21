import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../cache/redis.service';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsPubSub } from './feature-flags.pubsub';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import { FEATURE_FLAG_L2_KEY } from './types';
import type { FeatureFlag } from './types';

@Injectable()
export class FeatureFlagsCache implements OnModuleInit {
    private readonly logger = new Logger(FeatureFlagsCache.name);
    /** L1 có hạn dùng: tin báo hủy qua Pub/Sub bị lỡ thì sai tối đa l1TtlMs, không phải tới lúc restart. */
    private readonly l1: Map<string, { flag: FeatureFlag; expiresAt: number }> = new Map();
    /** Negative cache — names confirmed not to exist (avoid repeated PG hits). Value = expiresAt. */
    private readonly l1Negative: Map<string, number> = new Map();
    private readonly l2Key: string;
    private readonly l2TtlSeconds: number;
    private readonly l1TtlMs: number;

    constructor(
        private readonly repository: FeatureFlagsRepository,
        private readonly pubsub: FeatureFlagsPubSub,
        private readonly metrics: FeatureFlagsMetrics,
        private readonly redisService: RedisService,
        private readonly configService: ConfigService,
    ) {
        this.l2Key = FEATURE_FLAG_L2_KEY;
        this.l2TtlSeconds = Number(this.configService.get('featureFlags.l2TtlSeconds') ?? 60);
        this.l1TtlMs =
            1000 *
            Number(
                this.configService.get('featureFlags.l1TtlSeconds') ?? process.env.FEATURE_FLAGS_L1_TTL_SECONDS ?? 30,
            );
    }

    async onModuleInit() {
        // 1) Warm L1 from PG (single query)
        await this.warmL1();
        // 2) Wire invalidation handler — fires on Pub/Sub message
        this.pubsub.onInvalidation((msg) => {
            this.l1.delete(msg.flagName);
            this.l1Negative.delete(msg.flagName);
        });
        // 3) Mất kết nối subscribe = có thể đã lỡ tin báo hủy → bỏ toàn bộ L1, đọc lại từ L2/PG
        this.pubsub.onReconnect(() => {
            this.clearL1();
            this.metrics.invalidations.inc({ flag: '*', reason: 'resubscribe' });
            this.logger.warn('Pub/Sub reconnected — L1 cleared (invalidations may have been missed)');
        });
        this.logger.log(`L1 warmed with ${this.l1.size} flags`);
    }

    private async warmL1(): Promise<void> {
        const flags = await this.repository.findAll();
        this.clearL1();
        for (const f of flags) this.setL1(f.name, f);
    }

    /** Get flag — try L1, then L2, then PG. Returns null if not found anywhere. */
    async get(name: string): Promise<FeatureFlag | null> {
        // L1 — in-memory Map
        const now = Date.now();
        const l1Hit = this.l1.get(name);
        if (l1Hit && l1Hit.expiresAt > now) {
            this.metrics.cacheHits.inc({ layer: 'l1' });
            return l1Hit.flag;
        }
        if (l1Hit) this.l1.delete(name);
        const negativeUntil = this.l1Negative.get(name);
        if (negativeUntil !== undefined && negativeUntil > now) {
            this.metrics.cacheHits.inc({ layer: 'l1' });
            return null;
        }
        if (negativeUntil !== undefined) this.l1Negative.delete(name);

        // L2 — Redis hash
        try {
            const client = this.redisService.getClient();
            const raw = await client.hget(this.l2Key, name);
            if (raw) {
                this.metrics.cacheHits.inc({ layer: 'l2' });
                const flag = JSON.parse(raw) as FeatureFlag;
                this.setL1(name, flag);
                return flag;
            }
        } catch (err) {
            this.metrics.evalErrors.inc({ source: 'redis' });
            this.logger.warn(`L2 read failed for "${name}": ${String(err)}`);
            // fall through to PG
        }

        // PG fallback — repository
        try {
            const flag = await this.repository.findByName(name);
            this.metrics.cacheHits.inc({ layer: 'pg' });
            if (flag) {
                this.setL1(name, flag);
                await this.writeL2Safe(name, flag);
                return flag;
            }
            this.l1Negative.set(name, Date.now() + this.l1TtlMs);
            return null;
        } catch (err) {
            this.metrics.evalErrors.inc({ source: 'pg' });
            this.logger.error(`PG read failed for "${name}": ${String(err)}`);
            return null;
        }
    }

    /** Invalidate a flag across all instances. Called by service after write. */
    async invalidate(name: string, version: number, action: 'updated' | 'deleted'): Promise<void> {
        // 1) Local L1 (other instances handled by subscriber)
        this.l1.delete(name);
        this.l1Negative.delete(name);
        // 2) L2 (shared source for all instances)
        await this.deleteL2Safe(name);
        // 3) Broadcast Pub/Sub
        await this.pubsub.publish({ flagName: name, version, action });
        this.metrics.invalidations.inc({ flag: name, reason: action });
    }

    private setL1(name: string, flag: FeatureFlag): void {
        this.l1.set(name, { flag, expiresAt: Date.now() + this.l1TtlMs });
    }

    private clearL1(): void {
        this.l1.clear();
        this.l1Negative.clear();
    }

    private async writeL2Safe(name: string, flag: FeatureFlag): Promise<void> {
        try {
            const client = this.redisService.getClient();
            await client.hset(this.l2Key, name, JSON.stringify(flag));
            // TTL on the hash key as safety net (per-field TTL not native in Redis).
            await client.expire(this.l2Key, this.l2TtlSeconds);
        } catch (err) {
            this.logger.warn(`L2 write failed for "${name}": ${String(err)}`);
        }
    }

    private async deleteL2Safe(name: string): Promise<void> {
        try {
            const client = this.redisService.getClient();
            await client.hdel(this.l2Key, name);
        } catch (err) {
            this.logger.warn(`L2 delete failed for "${name}": ${String(err)}`);
        }
    }
}
