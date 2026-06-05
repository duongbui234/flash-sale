import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mock } from 'jest-mock-extended';
import { CsrfService } from './csrf.service';
import { CsrfGuard } from './csrf.guard';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from './csrf.constants';

function makeCtx(opts: {
    type?: string;
    method?: string;
    cookieToken?: string;
    headerToken?: string;
    exempt?: boolean;
}): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    ctx.getType.mockReturnValue(opts.type ?? 'http');
    ctx.getHandler.mockReturnValue(() => {});
    ctx.getClass.mockReturnValue((() => {}) as never);

    const req = {
        method: opts.method ?? 'POST',
        cookies: opts.cookieToken !== undefined ? { [CSRF_COOKIE_NAME]: opts.cookieToken } : {},
        headers: opts.headerToken !== undefined ? { [CSRF_HEADER_NAME]: opts.headerToken } : {},
    };
    ctx.switchToHttp.mockReturnValue({ getRequest: () => req } as never);
    return ctx;
}

describe('CsrfGuard', () => {
    let csrfService: jest.Mocked<CsrfService>;
    let reflector: Reflector;
    let guard: CsrfGuard;

    beforeEach(() => {
        csrfService = mock<CsrfService>();
        reflector = new Reflector();
        guard = new CsrfGuard(reflector, csrfService);
    });

    it('passes through non-HTTP context (e.g. RabbitMQ)', () => {
        const ctx = makeCtx({ type: 'rmq' });
        expect(guard.canActivate(ctx)).toBe(true);
    });

    it('passes GET requests without checking CSRF', () => {
        const ctx = makeCtx({ method: 'GET' });
        expect(guard.canActivate(ctx)).toBe(true);
        expect(csrfService.verify).not.toHaveBeenCalled();
    });

    it('passes HEAD requests without checking CSRF', () => {
        const ctx = makeCtx({ method: 'HEAD' });
        expect(guard.canActivate(ctx)).toBe(true);
        expect(csrfService.verify).not.toHaveBeenCalled();
    });

    it('passes OPTIONS requests without checking CSRF', () => {
        const ctx = makeCtx({ method: 'OPTIONS' });
        expect(guard.canActivate(ctx)).toBe(true);
        expect(csrfService.verify).not.toHaveBeenCalled();
    });

    it('bypasses check on @CsrfExempt() endpoint', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);
        const ctx = makeCtx({ method: 'POST' });
        expect(guard.canActivate(ctx)).toBe(true);
        expect(csrfService.verify).not.toHaveBeenCalled();
    });

    it('allows POST when cookie and header match', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        csrfService.verify.mockReturnValue(true);
        const ctx = makeCtx({ method: 'POST', cookieToken: 'tok', headerToken: 'tok' });
        expect(guard.canActivate(ctx)).toBe(true);
    });

    it('throws Forbidden when cookie and header mismatch', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        csrfService.verify.mockReturnValue(false);
        const ctx = makeCtx({ method: 'POST', cookieToken: 'tok1', headerToken: 'tok2' });
        expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('throws Forbidden when cookie is missing', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        csrfService.verify.mockReturnValue(false);
        const ctx = makeCtx({ method: 'PUT', cookieToken: undefined, headerToken: 'tok' });
        expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('throws Forbidden when header is missing', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        csrfService.verify.mockReturnValue(false);
        const ctx = makeCtx({ method: 'DELETE', cookieToken: 'tok', headerToken: undefined });
        expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    });

    it('allows PATCH request with matching tokens', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
        csrfService.verify.mockReturnValue(true);
        const ctx = makeCtx({ method: 'PATCH', cookieToken: 'abc', headerToken: 'abc' });
        expect(guard.canActivate(ctx)).toBe(true);
    });
});
