export const PAYMENT_ROUTING_KEYS = {
    FAILED: 'payment.failed',
} as const;

export type PaymentRoutingKey = (typeof PAYMENT_ROUTING_KEYS)[keyof typeof PAYMENT_ROUTING_KEYS];
