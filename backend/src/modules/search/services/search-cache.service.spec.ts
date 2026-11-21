import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { mock } from 'jest-mock-extended';
import { RedisService } from 'src/core/cache/redis.service';
import { SearchCacheService } from './search-cache.service';

/** Redis giả tối thiểu: SCAN trả theo mẻ (có thể trùng key như Redis thật), UNLINK xóa khỏi store. */
function fakeRedis(keys: string[], pages: string[][]) {
    const store = new Set(keys);
    const client = {
        keys: jest.fn(),
        del: jest.fn(),
        scan: jest.fn<(cursor: string, ...args: unknown[]) => Promise<[string, string[]]>>((cursor) => {
            const i = Number(cursor);
            const next = i + 1 < pages.length ? String(i + 1) : '0';
            return Promise.resolve([next, pages[i]]);
        }),
        unlink: jest.fn((...ks: string[]) => Promise.resolve(ks.filter((k) => store.delete(k)).length)),
    };
    return { client, store };
}

describe('SearchCacheService.invalidate', () => {
    let service: SearchCacheService;
    let redis: ReturnType<typeof mock<RedisService>>;

    beforeEach(() => {
        redis = mock<RedisService>();
        service = new SearchCacheService(redis);
    });

    it('quét bằng SCAN theo mẻ và xóa bằng UNLINK, không gọi KEYS hay DEL', async () => {
        const { client, store } = fakeRedis(
            ['search:a', 'search:b', 'search:c', 'other:x'],
            [['search:a'], [], ['search:b', 'search:c']],
        );
        redis.getClient.mockReturnValue(client as never);

        await expect(service.invalidate('search:*', 2)).resolves.toBe(3);
        expect(client.scan).toHaveBeenCalledTimes(3);
        expect(client.scan).toHaveBeenNthCalledWith(1, '0', 'MATCH', 'search:*', 'COUNT', 2);
        expect(client.keys).not.toHaveBeenCalled();
        expect(client.del).not.toHaveBeenCalled();
        expect([...store]).toEqual(['other:x']);
    });

    it('key trùng giữa các mẻ SCAN chỉ bị UNLINK một lần', async () => {
        const { client } = fakeRedis(['search:a', 'search:b'], [['search:a', 'search:b'], ['search:a']]);
        redis.getClient.mockReturnValue(client as never);

        await expect(service.invalidate('search:*')).resolves.toBe(2);
        expect(client.unlink).toHaveBeenCalledTimes(1);
    });

    it('không có key khớp: trả 0, không gọi UNLINK', async () => {
        const { client } = fakeRedis([], [[]]);
        redis.getClient.mockReturnValue(client as never);

        await expect(service.invalidate('search:*')).resolves.toBe(0);
        expect(client.unlink).not.toHaveBeenCalled();
    });
});
