import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { Counter, Histogram, register } from 'prom-client';

/**
 * Phase 15 — HTTP request duration histogram + total counter.
 *
 * Metric instances defined at module-level (file scope, evaluated once) to
 * avoid duplicate-registration errors if NestJS re-instantiates the middleware.
 *
 * Histogram buckets cover sub-10ms to 5s — adjust if p99 baseline shifts.
 */
const httpRequestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status_code'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [register],
});

const httpRequestsTotal = new Counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests',
    labelNames: ['method', 'route', 'status_code'] as const,
    registers: [register],
});

@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
    use(req: Request, res: Response, next: NextFunction): void {
        const start = Date.now();
        res.on('finish', () => {
            // Cast to typed shape — Express types req.route as any; we only need .path string.
            const routeShape = req.route as { path?: string } | undefined;
            const route = routeShape?.path ?? req.path;
            const labels = {
                method: req.method,
                route,
                status_code: String(res.statusCode),
            };
            httpRequestDuration.observe(labels, (Date.now() - start) / 1000);
            httpRequestsTotal.inc(labels);
        });
        next();
    }
}
