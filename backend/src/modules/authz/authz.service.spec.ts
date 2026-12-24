import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { mock } from 'jest-mock-extended';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { PERMISSION_DEFS, PERMISSIONS, ROLE_PERMISSIONS } from '@flash-sale/shared-types';
import { AuthzService } from './authz.service';
import { permissionsOfRole } from './testing/code-role-guard';

describe('AuthzService.invalidateCache', () => {
    let del: jest.Mock<(...keys: string[]) => Promise<number>>;
    let service: AuthzService;

    beforeEach(() => {
        del = jest.fn<(...keys: string[]) => Promise<number>>().mockResolvedValue(1);
        const redis = mock<RedisService>();
        redis.getClient.mockReturnValue({ del } as never);
        service = new AuthzService(mock<PrismaService>(), redis);
    });

    const deletedKeys = () => del.mock.calls.flat().sort();

    it('USER: xóa cache của USER và mọi role kế thừa nó theo cả chuỗi (SELLER, ADMIN)', async () => {
        await service.invalidateCache('USER');
        expect(deletedKeys()).toEqual(['perms:ADMIN', 'perms:SELLER', 'perms:USER']);
    });

    it('SELLER: xóa SELLER và ADMIN, không đụng USER', async () => {
        await service.invalidateCache('SELLER');
        expect(deletedKeys()).toEqual(['perms:ADMIN', 'perms:SELLER']);
    });

    it('ADMIN: chỉ xóa ADMIN (không role nào kế thừa ADMIN)', async () => {
        await service.invalidateCache('ADMIN');
        expect(deletedKeys()).toEqual(['perms:ADMIN']);
    });
});

describe('ROLE_PERMISSIONS (NB-047, NB-048)', () => {
    it('USER có order:update (huỷ đơn, xác nhận đã nhận, yêu cầu hoàn)', () => {
        expect(ROLE_PERMISSIONS.USER).toContain('order:update');
    });

    it('USER và SELLER không có payment:read-all, vẫn giữ payment:read', () => {
        expect(permissionsOfRole('USER').has('payment:read-all')).toBe(false);
        expect(permissionsOfRole('SELLER').has('payment:read-all')).toBe(false);
        expect(permissionsOfRole('USER').has('payment:read')).toBe(true);
        expect(permissionsOfRole('SELLER').has('payment:read')).toBe(true);
    });

    it('SELLER kế thừa order:update qua ROLE_HIERARCHY, ADMIN có payment:read-all qua __ALL__', () => {
        expect(permissionsOfRole('SELLER').has('order:update')).toBe(true);
        expect(permissionsOfRole('ADMIN').has('payment:read-all')).toBe(true);
    });

    it('payment:read-all nằm cuối khối PAYMENT (id DB cấp theo thứ tự upsert, id cũ không đổi)', () => {
        expect(PERMISSIONS.PAYMENT.READ_ALL).toBe('payment:read-all');
        expect(PERMISSION_DEFS.PAYMENT.READ_ALL.description).toBe('View all payments (admin)');
        expect(Object.keys(PERMISSION_DEFS.PAYMENT).at(-1)).toBe('READ_ALL');
    });
});
