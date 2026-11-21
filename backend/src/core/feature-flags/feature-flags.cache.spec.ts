import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { mock, mockDeep } from 'jest-mock-extended';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../cache/redis.service';
import { FeatureFlagsCache } from './feature-flags.cache';
import { FeatureFlagsRepository } from './feature-flags.repository';
import { FeatureFlagsPubSub } from './feature-flags.pubsub';
import { FeatureFlagsMetrics } from './feature-flags.metrics';
import type { FeatureFlag } from './types';

const flag = (name: string, enabled: boolean) => ({ name, enabled, version: 1 }) as unknown as FeatureFlag;

describe('FeatureFlagsCache L1', () => {
    let now: number;
    let repository: ReturnType<typeof mock<FeatureFlagsRepository>>;
    let pubsub: ReturnType<typeof mock<FeatureFlagsPubSub>>;
    let redisClient: { hget: jest.Mock; hset: jest.Mock; expire: jest.Mock; hdel: jest.Mock };
    let cache: FeatureFlagsCache;
    let onReconnect: () => void;

    beforeEach(async () => {
        now = 1_000_000;
        jest.spyOn(Date, 'now').mockImplementation(() => now);
        repository = mock<FeatureFlagsRepository>();
        repository.findAll.mockResolvedValue([flag('kill_switch', false)]);
        pubsub = mock<FeatureFlagsPubSub>();
        pubsub.onReconnect.mockImplementation((h) => {
            onReconnect = h;
        });
        redisClient = {
            hget: jest.fn<() => Promise<string | null>>().mockResolvedValue(null),
            hset: jest.fn<() => Promise<number>>().mockResolvedValue(1),
            expire: jest.fn<() => Promise<number>>().mockResolvedValue(1),
            hdel: jest.fn<() => Promise<number>>().mockResolvedValue(1),
        };
        const redis = mock<RedisService>();
        redis.getClient.mockReturnValue(redisClient as never);
        const config = mock<ConfigService>();
        config.get.mockImplementation((key: string) => (key === 'featureFlags.l1TtlSeconds' ? 30 : undefined));
        cache = new FeatureFlagsCache(repository, pubsub, mockDeep<FeatureFlagsMetrics>(), redis, config);
        await cache.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('trong TTL: trả từ L1, không hỏi Redis hay PG', async () => {
        now += 29_000;
        await expect(cache.get('kill_switch')).resolves.toMatchObject({ enabled: false });
        expect(redisClient.hget).not.toHaveBeenCalled();
        expect(repository.findByName).not.toHaveBeenCalled();
    });

    it('hết TTL: tự đọc lại nguồn, kể cả khi không nhận được tin báo hủy nào', async () => {
        repository.findByName.mockResolvedValue(flag('kill_switch', true)); // admin đã bật, tin Pub/Sub bị lỡ
        now += 31_000;
        await expect(cache.get('kill_switch')).resolves.toMatchObject({ enabled: true });
        expect(redisClient.hget).toHaveBeenCalledTimes(1);
        expect(repository.findByName).toHaveBeenCalledTimes(1);
    });

    it('negative cache cũng hết hạn: cờ tạo sau đó vẫn được thấy', async () => {
        repository.findByName.mockResolvedValueOnce(null);
        await expect(cache.get('new_flag')).resolves.toBeNull();
        await expect(cache.get('new_flag')).resolves.toBeNull();
        expect(repository.findByName).toHaveBeenCalledTimes(1); // lần 2 trúng negative cache

        repository.findByName.mockResolvedValueOnce(flag('new_flag', true));
        now += 31_000;
        await expect(cache.get('new_flag')).resolves.toMatchObject({ enabled: true });
    });

    it('Pub/Sub nối lại: xóa sạch L1, lần đọc sau đi xuống L2/PG', async () => {
        repository.findByName.mockResolvedValue(flag('kill_switch', true));
        onReconnect();
        await expect(cache.get('kill_switch')).resolves.toMatchObject({ enabled: true });
        expect(redisClient.hget).toHaveBeenCalledTimes(1);
    });
});
