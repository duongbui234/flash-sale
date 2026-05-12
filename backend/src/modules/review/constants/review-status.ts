import { ReviewStatus } from 'src/generated/prisma/client';

export const AGGREGATABLE_STATUSES = new Set<ReviewStatus>([ReviewStatus.PUBLISHED, ReviewStatus.FLAGGED]);

export function isAggregatable(status: ReviewStatus): boolean {
    return AGGREGATABLE_STATUSES.has(status);
}

export const PUBLIC_VISIBLE_STATUS: ReviewStatus = ReviewStatus.PUBLISHED;
