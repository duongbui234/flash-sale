import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from './csrf.constants';
import { CsrfService } from './csrf.service';
import { CSRF_EXEMPT_KEY } from './csrf-exempt.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly csrf: CsrfService,
    ) {}

    canActivate(context: ExecutionContext): boolean {
        // Non-HTTP contexts (RabbitMQ consumer, WS) — pass through.
        if (context.getType() !== 'http') return true;

        const req = context.switchToHttp().getRequest<Request>();
        if (SAFE_METHODS.has(req.method)) return true; // GET/HEAD/OPTIONS = read-only

        const exempt = this.reflector.getAllAndOverride<boolean>(CSRF_EXEMPT_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (exempt) return true;

        const cookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
        const header = req.headers[CSRF_HEADER_NAME] as string | undefined;
        if (!this.csrf.verify(cookie ?? '', header ?? '')) {
            throw new ForbiddenException('CSRF token invalid or missing');
        }
        return true;
    }
}
