import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { mock } from 'jest-mock-extended';
import { AuthzService } from '../authz.service';
import { PoliciesGuard } from './policies.guard';
import type { AppPermission } from '@flash-sale/shared-types';

function makeCtx(user?: { role: string }): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    ctx.getHandler.mockReturnValue(() => {});
    ctx.getClass.mockReturnValue((() => {}) as never);
    ctx.switchToHttp.mockReturnValue({ getRequest: () => ({ user }) } as never);
    return ctx;
}

describe('PoliciesGuard', () => {
    let reflector: Reflector;
    let authzService: jest.Mocked<AuthzService>;
    let guard: PoliciesGuard;

    beforeEach(() => {
        reflector = new Reflector();
        authzService = mock<AuthzService>();
        guard = new PoliciesGuard(reflector, authzService);
    });

    it('returns true when no @RequirePermissions metadata', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
        const ctx = makeCtx({ role: 'BUYER' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('returns true when permissions array is empty', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([]);
        const ctx = makeCtx({ role: 'BUYER' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('throws Forbidden when user is not authenticated', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['product:read' as AppPermission]);
        const ctx = makeCtx(undefined);
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('returns true when user has the required permission', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['product:read' as AppPermission]);
        authzService.enforcePermission.mockResolvedValue(true);
        const ctx = makeCtx({ role: 'SELLER' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('throws Forbidden when user lacks permission', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['product:delete' as AppPermission]);
        authzService.enforcePermission.mockResolvedValue(false);
        const ctx = makeCtx({ role: 'BUYER' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('checks all permissions and allows when all pass', async () => {
        const permissions = ['product:read', 'product:update'] as AppPermission[];
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(permissions);
        authzService.enforcePermission.mockResolvedValue(true);
        const ctx = makeCtx({ role: 'SELLER' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(authzService.enforcePermission).toHaveBeenCalledTimes(2);
    });

    it('throws Forbidden on first failing permission in list', async () => {
        const permissions = ['product:read', 'product:delete'] as AppPermission[];
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(permissions);
        authzService.enforcePermission
            .mockResolvedValueOnce(true) // product:read passes
            .mockResolvedValueOnce(false); // product:delete fails
        const ctx = makeCtx({ role: 'SELLER' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });
});
