import { IEvent } from '@nestjs/cqrs';
import type { Prisma } from 'src/generated/prisma/client';

export interface PaymentFailedEventPayload {
    paymentId: string;
    groupId: string;
    userId: string | null;
    amount: Prisma.Decimal;
    provider: string;
    providerTxnId: string | null;
    responseCode: string;
    failedAt: Date;
    occurredAt: Date;
}

export class PaymentFailedEvent implements IEvent {
    constructor(public readonly payload: PaymentFailedEventPayload) {}
}
