import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import {
    HealthCheck,
    HealthCheckResult,
    HealthCheckService,
    HealthIndicatorResult,
    MemoryHealthIndicator,
} from '@nestjs/terminus';
import { PrismaService } from '../core/database/prisma.service';
import { RedisService } from '../core/cache/redis.service';
import { Public } from '../common/decorators/public.decorator';
import { ElasticsearchHealthIndicator } from '../modules/search/infrastructure/elasticsearch.health';
import { RabbitMqHealthIndicator } from './rabbitmq.health';
import { ReadinessState } from '../lifecycle/readiness-state.service';

@Controller('health')
export class HealthController {
    constructor(
        private readonly health: HealthCheckService,
        private readonly memory: MemoryHealthIndicator,
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly rabbitmq: RabbitMqHealthIndicator,
        private readonly esIndicator: ElasticsearchHealthIndicator,
        private readonly readiness: ReadinessState,
    ) {}

    /**
     * Liveness — process alive + heap healthy. 512MB heap threshold triggers
     * orchestrator pod restart if a memory leak is suspected. Should NOT check
     * external deps — those failures don't mean the process needs restart.
     */
    @Get('live')
    @Public()
    @HealthCheck()
    live(): Promise<HealthCheckResult> {
        return this.health.check([
            (): Promise<HealthIndicatorResult> => this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
        ]);
    }

    /**
     * Readiness — can this pod serve traffic? Short-circuits to 503 during
     * ShutdownService.Phase1 (readiness.markNotReady flips the flag) so K8s/LB
     * removes the pod from rotation before Phase 2 drain begins.
     */
    @Get('ready')
    @Public()
    @HealthCheck()
    async ready(): Promise<HealthCheckResult> {
        if (!this.readiness.isReady()) {
            const downDetail = {
                readiness: { status: 'down', reason: 'shutting_down' },
            };
            throw new ServiceUnavailableException({
                status: 'error',
                info: {},
                error: downDetail,
                details: downDetail,
            });
        }
        return this.health.check([
            async (): Promise<HealthIndicatorResult> => {
                await this.prisma.$queryRaw`SELECT 1`;
                return { database: { status: 'up' } };
            },
            async (): Promise<HealthIndicatorResult> => {
                await this.redis.getClient().ping();
                return { redis: { status: 'up' } };
            },
            (): Promise<HealthIndicatorResult> => this.rabbitmq.isHealthy('rabbitmq'),
            (): Promise<HealthIndicatorResult> => this.esIndicator.isHealthy('elasticsearch'),
        ]);
    }

    /**
     * Backward-compat — existing monitors hitting /health continue to work.
     * Identical behavior to /health/ready.
     */
    @Get()
    @Public()
    @HealthCheck()
    legacy(): Promise<HealthCheckResult> {
        return this.ready();
    }
}
