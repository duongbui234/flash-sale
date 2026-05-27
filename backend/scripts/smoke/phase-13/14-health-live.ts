/**
 * Phase 13 Smoke 14 — HealthController.live() runs the memory_heap indicator.
 *
 * Strategy: stub HealthCheckService.check() to execute indicators and aggregate
 * results (mimicking Terminus). Stub MemoryHealthIndicator.checkHeap() to return
 * up. Direct instantiation — no Nest bootstrap. Verifies the controller wires
 * the memory check into the live() pipeline.
 */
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
import type { ReadinessState } from '../../../src/lifecycle/readiness-state.service';

async function main() {
    let checkCalledWithFnCount = -1;
    const stubHealth = {
        async check(indicators: HealthIndicatorFunction[]) {
            checkCalledWithFnCount = indicators.length;
            const results = await Promise.all(indicators.map((fn) => fn()));
            const info = Object.assign({}, ...results) as Record<string, HealthIndicatorResult[string]>;
            return { status: 'ok' as const, info, error: {}, details: info };
        },
    } as unknown as HealthCheckService;

    const stubMemory = {
        async checkHeap(key: string, _threshold: number): Promise<HealthIndicatorResult> {
            return { [key]: { status: 'up' } } as HealthIndicatorResult;
        },
    } as unknown as MemoryHealthIndicator;

    const stubReadiness = { isReady: () => true, markReady: () => undefined, markNotReady: () => undefined } as ReadinessState;
    const stubPrisma = { $queryRaw: async () => [] } as unknown as PrismaService;
    const stubRedis = { getClient: () => ({ ping: async () => 'PONG' }) } as unknown as RedisService;
    const stubRabbit = { isHealthy: async () => ({ rabbitmq: { status: 'up' as const } }) } as unknown as RabbitMqHealthIndicator;
    const stubEs = { isHealthy: async () => ({ elasticsearch: { status: 'up' as const } }) } as unknown as ElasticsearchHealthIndicator;

    const controller = new HealthController(stubHealth, stubMemory, stubPrisma, stubRedis, stubRabbit, stubEs, stubReadiness);
    const result = await controller.live();

    if (checkCalledWithFnCount !== 1) {
        console.error(`FAIL: live() called check() with ${checkCalledWithFnCount} indicators, expected 1 (memory_heap)`);
        process.exit(1);
    }
    if (result.status !== 'ok') {
        console.error(`FAIL: live() status=${result.status}, expected ok`);
        process.exit(1);
    }
    if (result.info?.memory_heap?.status !== 'up') {
        console.error(`FAIL: memory_heap missing or not up: ${JSON.stringify(result.info)}`);
        process.exit(1);
    }

    console.log('PASS: live() invokes 1 memory_heap indicator and returns ok');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
