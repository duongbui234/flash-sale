import { IEvent } from '@nestjs/cqrs';
import type { Prisma } from 'src/generated/prisma/client';

export interface PaymentRefundedEventPayload {
    paymentId: string;
    groupId: string;
    userId: string | null;
    amount: Prisma.Decimal;
    refundReason: string;
    refundedBy: string;
    refundTxnId: string;
    providerRefundId: string | null;
    refundedAt: Date;
    occurredAt: Date;
}

export class PaymentRefundedEvent implements IEvent {
    constructor(public readonly payload: PaymentRefundedEventPayload) {}
}
