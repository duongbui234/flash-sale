import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { JwtService } from '@nestjs/jwt';
import { RedisAdapter } from '@socket.io/redis-adapter';
import { mockDeep } from 'jest-mock-extended';
import { Server, type Socket } from 'socket.io';
import { RedisService } from 'src/core/cache/redis.service';
import { RealtimeSessionRegistry } from 'src/core/realtime/realtime-session.registry';
import { SocketAuthService } from 'src/core/realtime/socket-auth.service';
import { FlashSaleGateway } from './flash-sale.gateway';

describe('FlashSaleGateway user fanout', () => {
    let pubsub: EventEmitter;

    beforeEach(() => {
        pubsub = Object.assign(new EventEmitter(), {
            psubscribe: jest.fn(),
            subscribe: jest.fn(),
        });
    });

    function node() {
        const namespace = new Server().of('/flash-sale');
        // Chạy RedisAdapter thật; chỉ thay Redis Pub/Sub và transport bằng bộ nhớ.
        const publisher = Object.assign(new EventEmitter(), {
            // Kênh request (disconnectSockets, fetchSockets…) là SUBSCRIBE thường; broadcast là PSUBSCRIBE.
            publish: (channel: string, message: Buffer | string) =>
                channel.includes('-request#')
                    ? pubsub.emit('messageBuffer', Buffer.from(channel), Buffer.from(message))
                    : pubsub.emit('pmessageBuffer', null, Buffer.from(channel), message),
        });
        namespace.adapter = new RedisAdapter(namespace, publisher, pubsub);
        const jwt = mockDeep<JwtService>();
        const redis = mockDeep<RedisService>();
        // Phiên `sid-*` còn sống, không sid nào bị blocklist
        redis.getClient.mockReturnValue({
            get: jest.fn((key: string) => Promise.resolve(key.startsWith('session:') ? '{}' : null)),
        } as never);
        const sessions = new RealtimeSessionRegistry();
        const gateway = new FlashSaleGateway(new SocketAuthService(jwt, redis), sessions);
        gateway.server = namespace as unknown as Server;
        gateway.afterInit();

        async function connect(id: string, userId: string, tokenType = 'access') {
            const exp = Math.floor(Date.now() / 1000) + 900;
            jwt.verifyAsync.mockResolvedValue({ sub: userId, sid: `sid-${id}`, exp, tokenType });
            const socket = {
                id,
                handshake: { auth: { token: 'test-token' }, headers: {} },
                join: jest.fn((rooms: string | string[]) => namespace.adapter.addAll(id, new Set([rooms].flat()))),
                once: jest.fn(),
                disconnect: jest.fn(),
                notifyOutgoingListeners: jest.fn(),
                client: { writeToEngine: jest.fn() },
            };
            namespace.sockets.set(id, socket as unknown as Socket);
            await namespace.adapter.addAll(id, new Set([id]));
            await gateway.handleConnection(socket as unknown as Socket);
            return socket;
        }

        return { gateway, connect, jwt, redis, sessions };
    }

    it.each(['checkout_ready', 'order_result'])(
        'delivers %s with no target socket on the emitting instance',
        async (event) => {
            const worker = node();
            const remote = node();
            const tab1 = await remote.connect('remote-1', 'buyer');
            const tab2 = await remote.connect('remote-2', 'buyer');
            const other = await worker.connect('other-user', 'other');
            const payload = { campaignId: 'campaign', expiresInSeconds: 300, message: 'ready' };

            if (event === 'checkout_ready') worker.gateway.notifyCheckoutReady('buyer', payload);
            else
                worker.gateway.notifyOrderResult('buyer', {
                    campaignId: 'campaign',
                    status: 'success',
                    message: 'ready',
                });

            for (const tab of [tab1, tab2]) {
                expect(tab.notifyOutgoingListeners).toHaveBeenCalledTimes(1);
                expect(tab.notifyOutgoingListeners).toHaveBeenCalledWith(
                    expect.objectContaining({
                        nsp: '/flash-sale',
                        data: [event, expect.objectContaining({ campaignId: 'campaign' })],
                    }),
                );
                expect(tab.client.writeToEngine).toHaveBeenCalledTimes(1);
            }
            expect(other.client.writeToEngine).not.toHaveBeenCalled();
        },
    );

    it('delivers once to every local and remote tab and excludes other users', async () => {
        const first = node();
        const second = node();
        const local = await first.connect('local', 'buyer');
        const remote = await second.connect('remote', 'buyer');
        const other = await second.connect('other', 'other');

        first.gateway.notifyCheckoutReady('buyer', { campaignId: 'campaign', expiresInSeconds: 300, message: 'ready' });

        expect(local.client.writeToEngine).toHaveBeenCalledTimes(1);
        expect(remote.client.writeToEngine).toHaveBeenCalledTimes(1);
        expect(other.client.writeToEngine).not.toHaveBeenCalled();
    });

    it('logout on one pod disconnects only that session, on another pod', async () => {
        const api = node();
        const realtime = node();
        const loggedOut = await realtime.connect('tab-a', 'buyer');
        const sameUserOtherDevice = await realtime.connect('tab-b', 'buyer');

        api.sessions.disconnectSession('sid-tab-a');
        await new Promise((resolve) => setImmediate(resolve));

        expect(loggedOut.disconnect).toHaveBeenCalledWith(true);
        expect(sameUserOtherDevice.disconnect).not.toHaveBeenCalled();
    });

    it('rejects a token whose session is gone, without joining any room', async () => {
        const instance = node();
        instance.redis.getClient.mockReturnValue({ get: jest.fn(() => Promise.resolve(null)) } as never);
        const socket = await instance.connect('tab', 'buyer');
        expect(socket.disconnect).toHaveBeenCalledTimes(1);
        expect(socket.join).not.toHaveBeenCalled();
    });

    it('joins the authenticated user room', async () => {
        const instance = node();
        const socket = await instance.connect('tab', 'buyer');
        expect(socket.join).toHaveBeenCalledWith(['user:buyer', 'session:sid-tab']);
    });

    it.each(['refresh', 'invalid-signature', 'missing-user'])('does not join a user room for %s', async (reason) => {
        const instance = node();
        if (reason === 'invalid-signature')
            instance.jwt.verifyAsync.mockRejectedValueOnce(new Error('invalid signature'));
        const socket = await instance.connect(
            'tab',
            reason === 'missing-user' ? '' : 'buyer',
            reason === 'refresh' ? 'refresh' : 'access',
        );
        expect(socket.disconnect).toHaveBeenCalledTimes(1);
        expect(socket.join).not.toHaveBeenCalled();
    });
});
