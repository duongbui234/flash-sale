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
    private readonly l1: Map<string, FeatureFlag> = new Map();
    /** Negative cache — names confirmed not to exist (avoid repeated PG hits). */
    private readonly l1Negative: Set<string> = new Set();
    private readonly l2Key: string;
    private readonly l2TtlSeconds: number;

    constructor(
        private readonly repository: FeatureFlagsRepository,
        private readonly pubsub: FeatureFlagsPubSub,
        private readonly metrics: FeatureFlagsMetrics,
        private readonly redisService: RedisService,
        private readonly configService: ConfigService,
    ) {
        this.l2Key = FEATURE_FLAG_L2_KEY;
        this.l2TtlSeconds = Number(this.configService.get('featureFlags.l2TtlSeconds') ?? 60);
    }

    async onModuleInit() {
        // 1) Warm L1 from PG (single query)
        await this.warmL1();
        // 2) Wire invalidation handler — fires on Pub/Sub message
        this.pubsub.onInvalidation((msg) => {
            this.l1.delete(msg.flagName);
            this.l1Negative.delete(msg.flagName);
        });
        this.logger.log(`L1 warmed with ${this.l1.size} flags`);
    }

    private async warmL1(): Promise<void> {
        const flags = await this.repository.findAll();
        this.l1.clear();
        this.l1Negative.clear();
        for (const f of flags) this.l1.set(f.name, f);
    }

    /** Get flag — try L1, then L2, then PG. Returns null if not found anywhere. */
    async get(name: string): Promise<FeatureFlag | null> {
        // L1 — in-memory Map
        const l1Hit = this.l1.get(name);
        if (l1Hit) {
            this.metrics.cacheHits.inc({ layer: 'l1' });
            return l1Hit;
        }
        if (this.l1Negative.has(name)) {
            this.metrics.cacheHits.inc({ layer: 'l1' });
            return null;
        }

        // L2 — Redis hash
        try {
            const client = this.redisService.getClient();
            const raw = await client.hget(this.l2Key, name);
            if (raw) {
                this.metrics.cacheHits.inc({ layer: 'l2' });
                const flag = JSON.parse(raw) as FeatureFlag;
                this.l1.set(name, flag);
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
                this.l1.set(name, flag);
                await this.writeL2Safe(name, flag);
                return flag;
            }
            this.l1Negative.add(name);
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
