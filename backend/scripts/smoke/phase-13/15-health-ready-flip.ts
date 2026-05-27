/**
 * Phase 13 Smoke 15 — HealthController.ready() returns ok when readiness up,
 * throws ServiceUnavailableException when readiness flipped to not-ready.
 *
 * Direct instantiation with stubbed HealthCheckService — tests the controller's
 * own short-circuit logic, independent of Terminus internals.
 */
import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../../../src/health/health.controller';
import type {
    HealthCheckService,
    HealthIndicatorFunction,
    HealthIndicatorResult,
    MemoryHealthIndicator,
} from '@nestjs/terminus';
import type { PrismaService } from '../../../src/core/database/prisma.service';
import type { RedisService } from '../../../src/core/cache/redis.service';
import type { RabbitMqHealthIndicator } from '../../../src/health/rabbitmq.health';
import type { ElasticsearchHealthIndicator } from '../../../src/modules/search/infrastructure/elasticsearch.health';
import { ReadinessState } from '../../../src/lifecycle/readiness-state.service';

async function main() {
    let lastCheckIndicatorCount = -1;
    const stubHealth = {
        async check(indicators: HealthIndicatorFunction[]) {
            lastCheckIndicatorCount = indicators.length;
            const results = await Promise.all(indicators.map((fn) => fn()));
            const info = Object.assign({}, ...results) as Record<string, HealthIndicatorResult[string]>;
            return { status: 'ok' as const, info, error: {}, details: info };
        },
    } as unknown as HealthCheckService;

    const stubMemory = {} as MemoryHealthIndicator;
    const stubPrisma = { $queryRaw: async () => [{ ok: 1 }] } as unknown as PrismaService;
    const stubRedis = { getClient: () => ({ ping: async () => 'PONG' }) } as unknown as RedisService;
    const stubRabbit = { isHealthy: async () => ({ rabbitmq: { status: 'up' as const } }) } as unknown as RabbitMqHealthIndicator;
    const stubEs = { isHealthy: async () => ({ elasticsearch: { status: 'up' as const } }) } as unknown as ElasticsearchHealthIndicator;

    // Real ReadinessState (not stub) — exercise the actual flip behavior.
    const readiness = new ReadinessState();
    const controller = new HealthController(stubHealth, stubMemory, stubPrisma, stubRedis, stubRabbit, stubEs, readiness);

    // 1. Happy path: ready() returns ok with 4 indicators called.
    const okResult = await controller.ready();
    if (okResult.status !== 'ok') {
        console.error(`FAIL: ready() status=${okResult.status}, expected ok`);
        process.exit(1);
    }
    if (lastCheckIndicatorCount !== 4) {
        console.error(`FAIL: ready() called check() with ${lastCheckIndicatorCount} indicators, expected 4 (DB+Redis+RabbitMQ+ES)`);
        process.exit(1);
    }
    const expectedKeys = ['database', 'redis', 'rabbitmq', 'elasticsearch'];
    for (const k of expectedKeys) {
        if (okResult.info?.[k]?.status !== 'up') {
            console.error(`FAIL: ${k} status=${okResult.info?.[k]?.status}, expected up`);
            process.exit(1);
        }
    }

    // 2. Flip readiness → ready() must throw ServiceUnavailableException before check() runs.
    readiness.markNotReady();
    lastCheckIndicatorCount = -1; // reset to detect whether check() was called
    try {
        await controller.ready();
        console.error('FAIL: ready() did not throw after markNotReady()');
        process.exit(1);
    } catch (err) {
        if (!(err instanceof ServiceUnavailableException)) {
            console.error(`FAIL: threw ${(err as Error).constructor.name}, expected ServiceUnavailableException`);
            process.exit(1);
        }
        if (lastCheckIndicatorCount !== -1) {
            console.error('FAIL: check() was invoked after readiness flipped — short-circuit failed');
            process.exit(1);
        }
        const body = (err as ServiceUnavailableException).getResponse() as { details?: { readiness?: { status?: string; reason?: string } } };
        if (body.details?.readiness?.reason !== 'shutting_down') {
            console.error(`FAIL: 503 body missing readiness.reason=shutting_down, got ${JSON.stringify(body)}`);
            process.exit(1);
        }
    }

    console.log('PASS: ready() ok with 4 indicators when up, throws 503 short-circuit when readiness flipped');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
