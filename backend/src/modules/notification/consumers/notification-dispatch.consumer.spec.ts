import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { ConsumeMessage } from 'amqplib';
import { mockDeep, type DeepMockProxy } from 'jest-mock-extended';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { ORDER_ROUTING_KEYS } from 'src/modules/order/constants/order-events';
import { FLASH_SALE_NOTIFICATION_ROUTING_KEYS } from 'src/modules/flash-sale/constants/flash-sale-events';
import { InAppDispatcher } from '../dispatchers/in-app.dispatcher';
import { EmailDispatcher } from '../dispatchers/email.dispatcher';
import { SocketDispatcher } from '../dispatchers/socket.dispatcher';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { NotificationTemplateService } from '../services/notification-template.service';
import { NotificationDispatchConsumer } from './notification-dispatch.consumer';

// Không khởi tạo transport AMQP trong test dispatch bằng lời gọi trực tiếp.
jest.mock('amqp-connection-manager', () => ({}));

describe('NotificationDispatchConsumer channel preferences', () => {
    let prisma: DeepMockProxy<PrismaService>;
    let socket: DeepMockProxy<SocketDispatcher>;
    let email: DeepMockProxy<EmailDispatcher>;
    let prefs: DeepMockProxy<NotificationPreferenceService>;
    let consumer: NotificationDispatchConsumer;

    beforeEach(() => {
        prisma = mockDeep<PrismaService>();
        socket = mockDeep<SocketDispatcher>();
        email = mockDeep<EmailDispatcher>();
        prefs = mockDeep<NotificationPreferenceService>();
        const processed = mockDeep<ProcessedEventService>();
        processed.markProcessed.mockResolvedValue(true);
        prisma.$transaction.mockImplementation(async (handler: (tx: PrismaService) => Promise<unknown>) =>
            handler(prisma),
        );
        prisma.notification.upsert.mockResolvedValue({
            id: 'notification',
            userId: 'buyer',
            eventId: 'event',
            type: 'ORDER_PAID',
            title: 'Paid',
            body: 'Order paid',
            metadata: { orderId: 'order', link: '/orders/order' },
            isRead: false,
            readAt: null,
            createdAt: new Date('2026-01-01T00:00:00Z'),
        });
        prisma.notification.count.mockResolvedValue(7);
        const templates = mockDeep<NotificationTemplateService>();
        templates.renderInApp.mockReturnValue({ title: 'Paid', body: 'Order paid' });
        const inApp = new InAppDispatcher(prisma, socket, prefs);
        consumer = new NotificationDispatchConsumer(prisma, processed, inApp, email, socket, templates, prefs);
    });

    function message(routingKey: string): ConsumeMessage {
        return {
            properties: { headers: { 'x-event-id': 'event', 'x-routing-key': routingKey } },
        } as unknown as ConsumeMessage;
    }

    it.each([
        [false, false],
        [false, true],
        [true, false],
        [true, true],
    ])(
        'IN_APP=%s SOCKET=%s operate independently without duplicate socket events',
        async (inAppEnabled, socketEnabled) => {
            prefs.isEnabled.mockImplementation((_userId, _type, channel) =>
                Promise.resolve(channel === 'IN_APP' ? inAppEnabled : channel === 'SOCKET' ? socketEnabled : true),
            );

            await expect(
                consumer.handle({ buyerId: 'buyer', orderId: 'order' }, message(ORDER_ROUTING_KEYS.PAID)),
            ).resolves.toBeUndefined();

            expect(prisma.notification.upsert).toHaveBeenCalledTimes(inAppEnabled ? 1 : 0);
            expect(socket.sendNew).toHaveBeenCalledTimes(socketEnabled ? 1 : 0);
            if (socketEnabled) {
                expect(socket.sendNew).toHaveBeenCalledWith(
                    'buyer',
                    expect.objectContaining({
                        id: inAppEnabled ? 'notification' : 'ephemeral-event-buyer',
                        type: 'ORDER_PAID',
                        title: 'Paid',
                        body: 'Order paid',
                        metadata: { orderId: 'order', link: '/orders/order' },
                    }),
                );
            }
            expect(socket.sendUnreadCount).toHaveBeenCalledTimes(inAppEnabled && socketEnabled ? 1 : 0);
            if (inAppEnabled && socketEnabled) expect(socket.sendUnreadCount).toHaveBeenCalledWith('buyer', 7);
            expect(email.send).toHaveBeenCalledWith(
                expect.objectContaining({
                    notificationId: inAppEnabled ? 'notification' : null,
                    userId: 'buyer',
                    eventId: 'event',
                }),
            );
        },
    );

    it.each([false, true])('keeps SOCKET-only specs working when SOCKET=%s', async (socketEnabled) => {
        prefs.isEnabled.mockResolvedValue(socketEnabled);
        await expect(
            consumer.handle(
                { userId: 'buyer', campaignId: 'campaign' },
                message(FLASH_SALE_NOTIFICATION_ROUTING_KEYS.CHECKOUT_READY),
            ),
        ).resolves.toBeUndefined();
        expect(prisma.notification.upsert).not.toHaveBeenCalled();
        expect(socket.sendNew).toHaveBeenCalledTimes(socketEnabled ? 1 : 0);
        expect(socket.sendUnreadCount).not.toHaveBeenCalled();
        expect(email.send).not.toHaveBeenCalled();
    });
});
