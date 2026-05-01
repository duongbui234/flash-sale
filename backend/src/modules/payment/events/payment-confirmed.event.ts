import { IEvent } from '@nestjs/cqrs';
import type { Prisma } from 'src/generated/prisma/client';

export interface PaymentConfirmedEventPayload {
    paymentId: string;
    groupId: string;
    userId: string | null;
    amount: Prisma.Decimal;
    currencyCode: string;
    provider: string;
    providerTxnId: string;
    paidAt: Date;
    occurredAt: Date;
}

export class PaymentConfirmedEvent implements IEvent {
    constructor(public readonly payload: PaymentConfirmedEventPayload) {}
}
