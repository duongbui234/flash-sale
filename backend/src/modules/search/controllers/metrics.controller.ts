import { Controller, Get, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '@common/decorators/public.decorator';
import { SearchMetrics } from '../metrics/search-metrics';

/**
 * Phase 11 Slice 6 — Prometheus scrape endpoint cho search subsystem.
 *
 *   GET /api/v1/metrics  (global prefix `api/v1` từ main.ts)
 *
 * `@Public()` opt-out khỏi JwtAuthGuard global — Prometheus scraper KHÔNG có JWT.
 *
 * Khi project có module khác cũng cần expose metrics (vd order/cart), nên gộp
 * thành một MetricsModule chung và merge registry. Tạm thời search là consumer
 * đầu tiên → giữ controller ở search module để cohesion cao.
 */
@ApiTags('Metrics')
@Controller('metrics')
@Public()
export class MetricsController {
    constructor(private readonly metrics: SearchMetrics) {}

    @Get()
    @ApiOperation({ summary: 'Prometheus scrape endpoint (text/plain)' })
    async getMetrics(@Res() res: Response): Promise<void> {
        res.set('Content-Type', this.metrics.registry.contentType);
        res.send(await this.metrics.registry.metrics());
    }
}
