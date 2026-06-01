import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { register } from 'prom-client';
import { Public } from 'src/common/decorators/public.decorator';
import { SkipResponseTransform } from 'src/common/decorators/skip-response-transform.decorator';

/**
 * Phase 15 — Prometheus scrape endpoint.
 *
 * Exposes default `prom-client` registry, which collects all metrics from:
 *   - Phase 13 resilience / lifecycle / throttler
 *   - Phase 14 feature flags
 *   - Phase 15 HTTP middleware + Node.js defaults + flash sale gauges
 *
 * @Public() — Prometheus scraper KHÔNG có JWT.
 * @SkipResponseTransform() — bypass JSON envelope; Prometheus needs raw text/plain.
 */
@ApiTags('Metrics')
@Controller()
export class MetricsController {
    @Get('metrics')
    @Public()
    @SkipResponseTransform()
    @Header('Content-Type', register.contentType)
    @ApiOperation({ summary: 'Prometheus scrape endpoint (text/plain)' })
    async metrics(): Promise<string> {
        return register.metrics();
    }
}
