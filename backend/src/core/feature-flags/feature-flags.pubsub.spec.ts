import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { EventEmitter } from 'events';
import { mock } from 'jest-mock-extended';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../cache/redis.service';

class FakeSubscriber extends EventEmitter {
    static last: FakeSubscriber;
    constructor() {
        super();
        FakeSubscriber.last = this;
    }
    subscribe = jest.fn(() => Promise.resolve(1));
    unsubscribe = jest.fn(() => Promise.resolve(1));
    quit = jest.fn(() => Promise.resolve('OK'));
}
jest.mock('ioredis', () => ({ __esModule: true, default: FakeSubscriber }));

// import sau jest.mock để FeatureFlagsPubSub dùng FakeSubscriber
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { FeatureFlagsPubSub } = require('./feature-flags.pubsub') as typeof import('./feature-flags.pubsub');

describe('FeatureFlagsPubSub reconnect', () => {
    let pubsub: InstanceType<typeof FeatureFlagsPubSub>;

    beforeEach(async () => {
        const config = mock<ConfigService>();
        config.getOrThrow.mockReturnValue('localhost');
        pubsub = new FeatureFlagsPubSub(mock<RedisService>(), config);
        await pubsub.onModuleInit();
    });

    it('gọi handler onReconnect mỗi khi kết nối subscribe sẵn sàng trở lại', () => {
        const onReconnect = jest.fn();
        pubsub.onReconnect(onReconnect);
        FakeSubscriber.last.emit('ready');
        FakeSubscriber.last.emit('ready');
        expect(onReconnect).toHaveBeenCalledTimes(2);
    });

    it('một handler lỗi không chặn handler khác', () => {
        const ok = jest.fn();
        pubsub.onReconnect(() => {
            throw new Error('boom');
        });
        pubsub.onReconnect(ok);
        FakeSubscriber.last.emit('ready');
        expect(ok).toHaveBeenCalledTimes(1);
    });

    it('tin báo hủy vẫn tới handler onInvalidation như cũ', () => {
        const onMsg = jest.fn<(msg: unknown) => void>();
        pubsub.onInvalidation(onMsg);
        FakeSubscriber.last.emit(
            'message',
            'feature-flags:invalidate',
            JSON.stringify({ flagName: 'x', version: 2, action: 'updated' }),
        );
        expect(onMsg).toHaveBeenCalledWith({ flagName: 'x', version: 2, action: 'updated' });
    });
});
