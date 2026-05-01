import { IEvent } from '@nestjs/cqrs';
import type { Prisma } from 'src/generated/prisma/client';

export interface PaymentExpiredEventPayload {
    paymentId: string;
    groupId: string;
    userId: string | null;
    amount: Prisma.Decimal;
    expiredAt: Date;
    occurredAt: Date;
}

export class PaymentExpiredEvent implements IEvent {
    constructor(public readonly payload: PaymentExpiredEventPayload) {}
}
