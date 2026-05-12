import { Injectable } from '@nestjs/common';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import type { ConsumeMessage } from 'amqplib';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { BaseConsumer } from 'src/modules/messaging/consumers/base-consumer';
import { ORDERS_DLX_EXCHANGE, ORDERS_EVENTS_EXCHANGE } from 'src/modules/messaging/topology';
import { REVIEW_DLX_EXCHANGE, REVIEW_EVENTS_EXCHANGE } from 'src/modules/review/constants/review-events';
import { InAppDispatcher } from '../dispatchers/in-app.dispatcher';
import { EmailDispatcher } from '../dispatchers/email.dispatcher';
import { SocketDispatcher } from '../dispatchers/socket.dispatcher';
import { NotificationTemplateService } from '../services/notification-template.service';
import { NotificationPreferenceService } from '../services/notification-preference.service';
import { EVENT_NOTIFICATION_MAP, NotificationSpec } from '../mappings/event-notification.map';
import type { EventPayload } from '../mappings/event-notification.map';

const QUEUE_NAME = 'notifications.dispatch.q';
const REVIEW_QUEUE_NAME = 'notifications.dispatch.review.q';

const ROUTING_KEYS = [
    'order.placed',
    'order.paid',
    'order.shipped',
    'order.delivered',
    'order.cancelled',
    'payment.failed',
    'refund.requested',
    'refund.approved',
    'seller.application.approved',
    'seller.application.rejected',
    'flash_sale.checkout_ready',
    'flash_sale.reminder',
];

// Phase 5.5 Slice 7 — review.events exchange dùng routing key tách biệt với orders.
// Subscribe trên queue riêng `notifications.dispatch.review.q` để giữ exchange/DLX
// cô lập theo domain (Outbox publisher đã route `aggregateType=ProductReview` về
// REVIEW_EVENTS_EXCHANGE — xem AGGREGATE_EXCHANGE_MAP).
const REVIEW_ROUTING_KEYS = ['review.created', 'review.replied', 'review.flagged'];

@Injectable()
export class NotificationDispatchConsumer extends BaseConsumer {
    protected readonly consumerName = 'notification-dispatch';

    constructor(
        prisma: PrismaService,
        processedEvents: ProcessedEventService,
        private readonly inApp: InAppDispatcher,
        private readonly email: EmailDispatcher,
        private readonly socket: SocketDispatcher,
        private readonly templates: NotificationTemplateService,
        private readonly prefs: NotificationPreferenceService,
    ) {
        super(prisma, processedEvents);
    }

    @RabbitSubscribe({
        exchange: ORDERS_EVENTS_EXCHANGE,
        routingKey: ROUTING_KEYS,
        queue: QUEUE_NAME,
        queueOptions: { durable: true, deadLetterExchange: ORDERS_DLX_EXCHANGE },
    })
    async handle(payload: EventPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.handleEnvelope(payload, raw);
    }

    /**
     * Phase 5.5 Slice 7 — 2nd subscriber cho review.events exchange.
     *
     * Tách @RabbitSubscribe (cùng class, cùng consumerName) vì:
     *   - Khác exchange (REVIEW_EVENTS_EXCHANGE vs ORDERS_EVENTS_EXCHANGE)
     *   - Khác DLX target → bind queue riêng `notifications.dispatch.review.q`
     *
     * Cùng `this.consumerName='notification-dispatch'` → dedup scope chia sẻ với handler
     * orders, tránh case publisher republish cùng eventId qua 2 exchange (lý thuyết
     * không xảy ra, nhưng giữ idempotent là tốt).
     */
    @RabbitSubscribe({
        exchange: REVIEW_EVENTS_EXCHANGE,
        routingKey: REVIEW_ROUTING_KEYS,
        queue: REVIEW_QUEUE_NAME,
        queueOptions: { durable: true, deadLetterExchange: REVIEW_DLX_EXCHANGE },
    })
    async handleReview(payload: EventPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.handleEnvelope(payload, raw);
    }

    /**
     * Shared envelope handler — extract routingKey từ header → lookup
     * EVENT_NOTIFICATION_MAP → dispatch từng spec. Logic identical cho cả
     * orders.events + review.events; tách thành method để 2 @RabbitSubscribe
     * dùng chung mà không duplicate code.
     */
    private handleEnvelope(payload: EventPayload, raw: ConsumeMessage): Promise<Nack | undefined> {
        return this.dispatch<EventPayload>(payload, raw, async (p) => {
            const headers: Record<string, unknown> = raw.properties.headers ?? {};
            const routingKeyHeader = headers['x-routing-key'];
            const routingKey =
                (typeof routingKeyHeader === 'string' ? routingKeyHeader : undefined) ??
                (raw.fields as { routingKey?: string } | undefined)?.routingKey;
            if (!routingKey) {
                this.logger.warn('Message missing routing key — skip');
                return;
            }
            const specs = EVENT_NOTIFICATION_MAP[routingKey];
            if (!specs) {
                this.logger.debug(`No notification mapping for ${routingKey} — skip`);
                return;
            }
            const eventIdHeader = headers['x-event-id'];
            const messageId = typeof raw.properties.messageId === 'string' ? raw.properties.messageId : undefined;
            const eventId = (typeof eventIdHeader === 'string' ? eventIdHeader : undefined) ?? messageId ?? 'unknown';
            for (const spec of specs) {
                await this.handleSpec(spec, p, eventId);
            }
        });
    }

    private async handleSpec(spec: NotificationSpec, payload: EventPayload, eventId: string): Promise<void> {
        // Defensive guard cho publisher gap: nếu publisher payload thiếu field cần thiết,
        // recipient(p) trả về undefined/null/[]. Filter trước khi xử lý để KHÔNG throw → KHÔNG nack message → KHÔNG DLX storm.
        const resolved = spec.recipient(payload);
        const rawRecipients: Array<string | undefined | null> =
            resolved === undefined ? [] : Array.isArray(resolved) ? resolved : [resolved];
        const recipients = rawRecipients.filter((id): id is string => typeof id === 'string' && id.length > 0);
        if (recipients.length === 0) {
            this.logger.warn(
                `Spec ${spec.type} resolved 0 valid recipients — publisher payload có thể thiếu field. eventId=${eventId}`,
            );
            return;
        }

        let tplData: Record<string, unknown>;
        let metadata: Record<string, unknown>;
        let title: string;
        let body: string;
        try {
            tplData = spec.templateData ? spec.templateData(payload) : payload;
            metadata = spec.metadata ? spec.metadata(payload) : {};
            ({ title, body } = this.templates.renderInApp(spec.template, tplData));
        } catch (err) {
            // Template render fail (template thiếu hoặc field undefined) → log warn, skip spec.
            // KHÔNG throw để event khác trong message vẫn được xử lý.
            this.logger.warn(`Render template ${spec.template} failed: ${(err as Error).message}. eventId=${eventId}`);
            return;
        }

        for (const userId of recipients) {
            // IN_APP (insert + InApp dispatcher tự fanout socket nếu SOCKET cũng enabled).
            // Capture notificationId để thread vào EMAIL → bật layer idempotency `EmailDeliveryLog.existsSent`.
            let notificationId: string | null = null;
            if (spec.channels.includes('IN_APP') && (await this.prefs.isEnabled(userId, spec.type, 'IN_APP'))) {
                const result = await this.inApp.send({ eventId, userId, type: spec.type, title, body, metadata });
                notificationId = result.notificationId;
            }
            // SOCKET-only spec — không có IN_APP, vẫn cần emit socket trực tiếp (ephemeral)
            if (
                !spec.channels.includes('IN_APP') &&
                spec.channels.includes('SOCKET') &&
                (await this.prefs.isEnabled(userId, spec.type, 'SOCKET'))
            ) {
                this.socket.sendNew(userId, {
                    id: `ephemeral-${eventId}-${userId}`,
                    type: spec.type,
                    title,
                    body,
                    metadata,
                    createdAt: new Date(),
                });
            }
            // EMAIL — pass notificationId nếu IN_APP đã insert (cho idempotency layer 2).
            if (spec.channels.includes('EMAIL') && (await this.prefs.isEnabled(userId, spec.type, 'EMAIL'))) {
                await this.email.send({
                    eventId,
                    notificationId,
                    userId,
                    type: spec.type,
                    templateName: spec.template,
                    templateData: tplData,
                });
            }
        }
    }
}
