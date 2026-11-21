import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { mock } from 'jest-mock-extended';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { AuthzService } from './authz.service';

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
