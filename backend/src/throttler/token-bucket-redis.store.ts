import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RedisService } from '../core/cache/redis.service';
import { ThrottlerMetrics } from './throttler.metrics';
import { RedisUnavailableError } from './throttler.exceptions';

export type ConsumeResult = {
    allowed: boolean;
    remaining: number;
    resetMs: number;
};

@Injectable()
export class TokenBucketRedisStore implements OnModuleInit {
    private readonly logger = new Logger(TokenBucketRedisStore.name);
    private readonly script: string;
    private sha?: string;

    constructor(
        private readonly redisService: RedisService,
        private readonly metrics: ThrottlerMetrics,
    ) {
        this.script = readFileSync(join(__dirname, 'token-bucket.lua'), 'utf-8');
    }

    async onModuleInit(): Promise<void> {
        try {
            this.sha = (await this.redisService.getClient().script('LOAD', this.script)) as string;
            this.logger.log({ event: 'lua_loaded', sha: this.sha });
        } catch (err) {
            this.logger.warn({ event: 'lua_load_failed', err: (err as Error).message });
        }
    }

    async consume(name: string, key: string, capacity: number, rate: number, cost = 1): Promise<ConsumeResult> {
        const start = Date.now();
        const args = [String(capacity), String(rate), String(cost), String(Date.now())];
        const client = this.redisService.getClient();
        try {
            let raw: unknown;
            if (this.sha) {
                try {
                    raw = await client.evalsha(this.sha, 1, key, ...args);
                } catch (err) {
                    if ((err as Error).message?.includes('NOSCRIPT')) {
                        this.sha = (await client.script('LOAD', this.script)) as string;
                        raw = await client.evalsha(this.sha, 1, key, ...args);
                    } else {
                        throw err;
                    }
                }
            } else {
                raw = await client.eval(this.script, 1, key, ...args);
            }
            const [allowed, remaining, resetMs] = raw as [number, number, number];
            return { allowed: allowed === 1, remaining, resetMs };
        } catch (err) {
            const msg = (err as Error).message ?? '';
            if (msg.includes('ECONNREFUSED') || msg.includes('Connection is closed') || msg.includes('READONLY')) {
                this.metrics.redisFailures.inc({ name });
                throw new RedisUnavailableError(msg);
            }
            throw err;
        } finally {
            this.metrics.redisLatency.observe({ name }, (Date.now() - start) / 1000);
        }
    }
}
