import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { RedisAdapter } from '@socket.io/redis-adapter';
import { mockDeep } from 'jest-mock-extended';
import { Server, type Socket } from 'socket.io';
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
            publish: (channel: string, message: Buffer) =>
                pubsub.emit('pmessageBuffer', null, Buffer.from(channel), message),
        });
        namespace.adapter = new RedisAdapter(namespace, publisher, pubsub);
        const jwt = mockDeep<JwtService>();
        const config = mockDeep<ConfigService>();
        config.getOrThrow.mockReturnValue('test-secret');
        const gateway = new FlashSaleGateway(jwt, config);
        gateway.server = namespace as unknown as Server;

        async function connect(id: string, userId: string, tokenType = 'access') {
            jwt.verifyAsync.mockResolvedValue({ sub: userId, tokenType });
            const socket = {
                id,
                handshake: { auth: { token: 'test-token' }, headers: {} },
                join: jest.fn((room: string) => namespace.adapter.addAll(id, new Set([room]))),
                disconnect: jest.fn(),
                notifyOutgoingListeners: jest.fn(),
                client: { writeToEngine: jest.fn() },
            };
            namespace.sockets.set(id, socket as unknown as Socket);
            await namespace.adapter.addAll(id, new Set([id]));
            await gateway.handleConnection(socket as unknown as Socket);
            return socket;
        }

        return { gateway, connect, jwt };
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

    it('joins the authenticated user room', async () => {
        const instance = node();
        const socket = await instance.connect('tab', 'buyer');
        expect(socket.join).toHaveBeenCalledWith('user:buyer');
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
