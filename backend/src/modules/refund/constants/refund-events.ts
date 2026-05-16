export const REFUND_ROUTING_KEYS = {
    REQUESTED: 'refund.requested',
    APPROVED: 'refund.approved',
    REJECTED: 'refund.rejected',
} as const;

export type RefundRoutingKey = (typeof REFUND_ROUTING_KEYS)[keyof typeof REFUND_ROUTING_KEYS];
