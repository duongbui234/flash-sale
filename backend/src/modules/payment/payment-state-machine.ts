import { PaymentStatus } from 'src/generated/prisma/client';
import { VALID_PAYMENT_TRANSITIONS } from './payment.constants';

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
    return VALID_PAYMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertPaymentTransition(from: PaymentStatus, to: PaymentStatus): void {
    if (!canTransition(from, to)) {
        throw new Error(`Invalid payment transition: ${from} → ${to}`);
    }
}
