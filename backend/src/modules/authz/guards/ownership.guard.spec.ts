import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector, ModuleRef } from '@nestjs/core';
import { mock } from 'jest-mock-extended';
import { OwnershipGuard } from './ownership.guard';

function makeCtx(opts: {
    resourceType?: string;
    user?: { id: string; role: string };
    paramId?: string;
}): ExecutionContext {
    const ctx = mock<ExecutionContext>();
    ctx.getHandler.mockReturnValue(() => {});
    ctx.getClass.mockReturnValue((() => {}) as never);
    const req = {
        user: opts.user,
        params: opts.paramId !== undefined ? { id: opts.paramId } : {},
    };
    ctx.switchToHttp.mockReturnValue({ getRequest: () => req } as never);
    return ctx;
}

describe('OwnershipGuard', () => {
    let reflector: Reflector;
    let moduleRef: ReturnType<typeof mock<ModuleRef>>;
    let guard: OwnershipGuard;

    let mockStrategy: { checkOwnership: jest.MockedFunction<any> };

    beforeEach(() => {
        reflector = new Reflector();
        moduleRef = mock<ModuleRef>();
        guard = new OwnershipGuard(reflector, moduleRef);
        mockStrategy = { checkOwnership: jest.fn() };
    });

    it('returns true when no @CheckOwnership metadata', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
        const ctx = makeCtx({});
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('throws Forbidden when user is not authenticated', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');
        const ctx = makeCtx({ user: undefined, paramId: 'res-1' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('returns true for ADMIN regardless of ownership', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');
        const ctx = makeCtx({ user: { id: 'admin-1', role: 'ADMIN' }, paramId: 'res-1' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(moduleRef.get).not.toHaveBeenCalled();
    });

    it('throws Forbidden when resourceId param is missing', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');
        const ctx = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: undefined });
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('throws Forbidden when resource type has no configured strategy', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('order'); // 'order' not in switch
        const ctx = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: 'res-1' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('returns true when strategy confirms ownership (product)', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');

        (moduleRef.get as jest.MockedFunction<any>).mockReturnValue(mockStrategy);
        mockStrategy.checkOwnership.mockResolvedValue(true);

        const ctx = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: 'prod-1' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(mockStrategy.checkOwnership).toHaveBeenCalledWith('user-1', 'prod-1');
    });

    it('throws Forbidden when strategy denies ownership', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');

        (moduleRef.get as jest.MockedFunction<any>).mockReturnValue(mockStrategy);
        mockStrategy.checkOwnership.mockResolvedValue(false);

        const ctx = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: 'prod-1' });
        await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    });

    it('returns true when strategy confirms ownership (shop)', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('shop');

        (moduleRef.get as jest.MockedFunction<any>).mockReturnValue(mockStrategy);
        mockStrategy.checkOwnership.mockResolvedValue(true);

        const ctx = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: 'shop-1' });
        await expect(guard.canActivate(ctx)).resolves.toBe(true);
    });

    it('caches strategy on second call to same resource type', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');

        (moduleRef.get as jest.MockedFunction<any>).mockReturnValue(mockStrategy);
        mockStrategy.checkOwnership.mockResolvedValue(true);

        const ctx1 = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: 'prod-1' });
        const ctx2 = makeCtx({ user: { id: 'user-1', role: 'SELLER' }, paramId: 'prod-2' });
        await guard.canActivate(ctx1);
        await guard.canActivate(ctx2);
        // moduleRef.get should only be called once (strategy cached after first call)
        expect(moduleRef.get).toHaveBeenCalledTimes(1);
    });

    it('handles array param by using first element', async () => {
        jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue('product');

        (moduleRef.get as jest.MockedFunction<any>).mockReturnValue(mockStrategy);
        mockStrategy.checkOwnership.mockResolvedValue(true);

        const ctx = mock<ExecutionContext>();
        ctx.getHandler.mockReturnValue(() => {});
        ctx.getClass.mockReturnValue((() => {}) as never);
        const req = { user: { id: 'user-1', role: 'SELLER' }, params: { id: ['prod-a', 'prod-b'] } };
        ctx.switchToHttp.mockReturnValue({ getRequest: () => req } as never);

        await expect(guard.canActivate(ctx)).resolves.toBe(true);
        expect(mockStrategy.checkOwnership).toHaveBeenCalledWith('user-1', 'prod-a');
    });
});
