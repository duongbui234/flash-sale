import type { OrderStatus } from 'src/generated/prisma/client';

// ============================================================================
// OrderTransitionedEvent — domain event emit qua @nestjs/cqrs EventBus.
//
// Step 14 SagaOrchestrator subscribe event này để track SagaState + dispatch
// compensation steps. Cross-process consumer dùng OutboxEvent (RabbitMQ).
//
// In-process EventBus chỉ là mediator nội bộ — Saga RxJS @Saga decorator pipe
// stream các event thành command. KHÔNG persist.
// ============================================================================

export class OrderTransitionedEvent {
    constructor(
        public readonly payload: {
            orderId: string;
            orderNumber: string;
            fromStatus: OrderStatus;
            toStatus: OrderStatus;
            changedBy: string; // userId UUID hoặc literal "SYSTEM"
            reason: string | null;
            metadata: Record<string, unknown> | null;
            occurredAt: Date;
        },
    ) {}
}
