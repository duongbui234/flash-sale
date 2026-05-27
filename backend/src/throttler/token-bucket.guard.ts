import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { throttlerConfig, RouteLimit } from './throttler.config';
import { TokenBucketRedisStore } from './token-bucket-redis.store';
import { ThrottlerMetrics } from './throttler.metrics';
import { ThrottlerException, RedisUnavailableError } from './throttler.exceptions';
import { TB_METADATA, TB_SKIP, TokenBucketDecoratorOptions } from './token-bucket.decorator';

type AuthedRequest = Request & { user?: { id?: string | number } };

@Injectable()
export class TokenBucketGuard implements CanActivate {
    private readonly logger = new Logger(TokenBucketGuard.name);

    constructor(
        private readonly reflector: Reflector,
        private readonly store: TokenBucketRedisStore,
        private readonly metrics: ThrottlerMetrics,
        @Inject(throttlerConfig.KEY) private readonly cfg: ConfigType<typeof throttlerConfig>,
    ) {}

    async canActivate(ctx: ExecutionContext): Promise<boolean> {
        const handler = ctx.getHandler();
        const cls = ctx.getClass();

        if (this.reflector.getAllAndOverride<boolean>(TB_SKIP, [handler, cls])) return true;

        const opts = this.reflector.getAllAndOverride<TokenBucketDecoratorOptions>(TB_METADATA, [handler, cls]);
        if (!opts) return true;

        const req = ctx.switchToHttp().getRequest<AuthedRequest>();
        const res = ctx.switchToHttp().getResponse<Response>();
        const limit = this.pickTier(opts, req);
        if (!limit) return true;

        const subject = req.user?.id ?? req.ip;
        const key = `tb:${opts.name}:${subject}`;

        try {
            const result = await this.store.consume(opts.name, key, limit.capacity, limit.rate, opts.cost ?? 1);
            this.attachHeaders(res, limit.capacity, result.remaining, result.resetMs);
            if (!result.allowed) {
                this.metrics.decisions.inc({ name: opts.name, outcome: 'deny' });
                this.logger.warn({
                    event: 'throttler_deny',
                    name: opts.name,
                    key,
                    remaining: 0,
                    reset_ms: result.resetMs,
                });
                throw new ThrottlerException(opts.name, result.resetMs);
            }
            this.metrics.decisions.inc({ name: opts.name, outcome: 'allow' });
            return true;
        } catch (err) {
            if (err instanceof RedisUnavailableError && this.cfg.failOpen) {
                this.logger.warn({ event: 'throttler_fail_open', name: opts.name, err: err.message });
                return true;
            }
            throw err;
        }
    }

    private pickTier(opts: TokenBucketDecoratorOptions, req: AuthedRequest): RouteLimit | undefined {
        const isAuth = Boolean(req.user?.id);
        // Decorator-level explicit single tier
        if (opts.rate !== undefined && opts.capacity !== undefined) {
            return { rate: opts.rate, capacity: opts.capacity };
        }
        // Decorator-level dual tier
        if (isAuth && opts.auth) return opts.auth;
        if (!isAuth && opts.anon) return opts.anon;
        if (opts.anon) return opts.anon;
        if (opts.auth) return opts.auth;
        // Fallback to config-file tier
        const route = this.cfg.routes[opts.name];
        if (!route) return undefined;
        if (isAuth && route.auth) return route.auth;
        if (route.anon) return route.anon;
        return route.auth;
    }

    private attachHeaders(res: Response, capacity: number, remaining: number, resetMs: number): void {
        res.setHeader('X-RateLimit-Limit', capacity);
        res.setHeader('X-RateLimit-Remaining', Math.max(0, remaining));
        const resetUnix = Math.ceil((Date.now() + resetMs) / 1000);
        res.setHeader('X-RateLimit-Reset', resetUnix);
        if (resetMs > 0 && remaining === 0) {
            res.setHeader('Retry-After', Math.ceil(resetMs / 1000));
        }
    }
}
