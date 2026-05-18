export const REVIEW_EVENTS_EXCHANGE = 'review.events';
export const REVIEW_DLX_EXCHANGE = 'review.events.dlx';
export const REVIEW_DLQ = 'review.events.dlq';

export const REVIEW_ROUTING_KEYS = {
    CREATED: 'review.created',
    EDITED: 'review.edited',
    REMOVED: 'review.removed',
    REPLIED: 'review.replied',
    FLAGGED: 'review.flagged',
    STATUS_CHANGED: 'review.status_changed',
    AGGREGATED: 'rating.aggregated',
} as const;

export type ReviewRoutingKey = (typeof REVIEW_ROUTING_KEYS)[keyof typeof REVIEW_ROUTING_KEYS];
