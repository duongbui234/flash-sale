import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import { RequestContext } from '../context/request-context';

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
    use(req: Request, res: Response, next: NextFunction): void {
        // Đọc từ header nếu có (do API Gateway forward từ upstream request)
        const correlationId = (req.headers['x-correlation-id'] as string) || `req-${randomUUID()}`;

        // Set vào header response để client có thể trace
        res.setHeader('X-Correlation-ID', correlationId);

        // Inject vào AsyncLocalStorage — tất cả code trong request này đều access được
        RequestContext.run(
            {
                correlationId,
                ip: req.ip ?? 'unknown',
                userAgent: req.headers['user-agent'] ?? 'unknown',
                startTime: Date.now(),
            },
            next,
        );
    }
}