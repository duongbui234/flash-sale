import { PaymentStatus } from 'src/generated/prisma/client';

// VNPay-specific response code mapping cho handleWebhook return value
export const WEBHOOK_RESPONSE = {
    SUCCESS: { rspCode: '00', message: 'Success' },
    ALREADY_PROCESSED: { rspCode: '00', message: 'Already processed' },
    PAYMENT_NOT_FOUND: { rspCode: '01', message: 'Payment not found' },
    PAYMENT_EXPIRED: { rspCode: '02', message: 'Payment already expired' },
    AMOUNT_MISMATCH: { rspCode: '04', message: 'Amount mismatch' },
    INVALID_SIGNATURE: { rspCode: '97', message: 'Invalid signature' },
    INTERNAL_ERROR: { rspCode: '99', message: 'Internal error' },
} as const;

// State machine — valid transitions từ source status
export const VALID_PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
    PENDING: ['COMPLETED', 'FAILED', 'EXPIRED'],
    COMPLETED: ['REFUNDED'],
    FAILED: [],
    EXPIRED: [],
    REFUNDED: [],
};

// Outbox event types
export const OUTBOX_AGGREGATE_TYPE_PAYMENT = 'Payment';
