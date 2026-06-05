import { describe, it, expect, beforeEach } from '@jest/globals';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mock } from 'jest-mock-extended';
import { RoleGuard } from './roles.guard';

function ctxWithUser(role?: string): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    const http = { getRequest: () => ({ user: role ? { role } : undefined }) };
    ctx.switchToHttp.mockReturnValue(http as never);
    ctx.getHandler.mockReturnValue(() => {});
    ctx.getClass.mockReturnValue((() => {}) as never);
    return ctx;
}

describe('RoleGuard', () => {
    let reflector: Reflector;
    let guard: RoleGuard;

    beforeEach(() => {
        reflector = new Reflector();
        guard = new RoleGuard(reflector);
    });

    it('allows when no @Roles metadata', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
        expect(guard.canActivate(ctxWithUser('BUYER'))).toBe(true);
    });

    it('allows when user role in required roles', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
        expect(guard.canActivate(ctxWithUser('ADMIN'))).toBe(true);
    });

    it('throws Forbidden when role mismatch', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
        expect(() => guard.canActivate(ctxWithUser('BUYER'))).toThrow(ForbiddenException);
    });

    it('throws Forbidden when no user', () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['ADMIN']);
        expect(() => guard.canActivate(ctxWithUser(undefined))).toThrow(ForbiddenException);
    });
});
