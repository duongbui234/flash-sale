import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService, HealthCheckResult, HealthIndicatorResult } from '@nestjs/terminus';
import { PrismaService } from '../core/database/prisma.service';
import { RedisService } from '../core/cache/redis.service';
import { Public } from '../common/decorators/public.decorator';
import { ElasticsearchHealthIndicator } from '../modules/search/infrastructure/elasticsearch.health';

@Controller('health')
export class HealthController {
    constructor(
        private readonly health: HealthCheckService,
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
        private readonly esIndicator: ElasticsearchHealthIndicator,
    ) {}

    @Get()
    @Public()
    @HealthCheck()
    check(): Promise<HealthCheckResult> {
        return this.health.check([
            async (): Promise<HealthIndicatorResult> => {
                await this.prisma.$queryRaw`SELECT 1`;
                return { database: { status: 'up' } };
            },
            async (): Promise<HealthIndicatorResult> => {
                await this.redis.getClient().ping();
                return { redis: { status: 'up' } };
            },
            (): Promise<HealthIndicatorResult> => this.esIndicator.isHealthy('elasticsearch'),
        ]);
    }
}
