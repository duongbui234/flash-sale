import { Injectable } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { OUTBOX_AGGREGATE_TYPES } from 'src/modules/outbox/constants/outbox-aggregate-types';
import { OutboxWriterService } from 'src/modules/outbox/outbox-writer.service';
import { REVIEW_ROUTING_KEYS } from '../constants/review-events';

// ============================================================================
// ReviewEventDispatcher — typed wrapper quanh OutboxWriterService.writeEvent.
//
// Mỗi method emitXxx() type-check payload theo từng routing key. Tất cả nhận
// `tx: Prisma.TransactionClient` để ghi outbox row TRONG SAME TX với business
// write (Outbox Pattern → atomic guarantee giữa business state và event).
//
// Payload interface phản ánh shape JSON sẽ thành AMQP message body — consumer
// bên review-aggregation đọc lại cùng shape (xem review-aggregation.consumer.ts).
// ============================================================================

export interface ReviewCreatedPayload {
    reviewId: string;
    productId: string;
    userId: string;
    shopId: string;
    orderId: string;
    orderItemId: string;
    rating: number;
    status: string;
    isAutoFlag: boolean;
}

export interface ReviewEditedPayload {
    reviewId: string;
    productId: string;
    oldRating: number;
    newRating: number;
    prevStatus: string;
    nextStatus: string;
}

export interface ReviewRemovedPayload {
    reviewId: string;
    productId: string;
    rating: number;
    prevStatus: string;
}

export interface ReviewRepliedPayload {
    reviewId: string;
    productId: string;
    userId: string;
    sellerId: string;
    shopId: string;
}

export interface ReviewFlaggedPayload {
    reviewId: string;
    productId: string;
    reason: string;
}

export interface ReviewStatusChangedPayload {
    reviewId: string;
    productId: string;
    rating: number;
    prevStatus: string;
    nextStatus: string;
}

export interface RatingAggregatedPayload {
    productId: string;
    avgRating: number | null;
    reviewCount: number;
}

@Injectable()
export class ReviewEventDispatcher {
    constructor(private readonly outbox: OutboxWriterService) {}

    emitCreated(tx: Prisma.TransactionClient, p: ReviewCreatedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW,
            aggregateId: p.reviewId,
            eventType: REVIEW_ROUTING_KEYS.CREATED,
            payload: p as unknown as Record<string, unknown>,
        });
    }

    emitEdited(tx: Prisma.TransactionClient, p: ReviewEditedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW,
            aggregateId: p.reviewId,
            eventType: REVIEW_ROUTING_KEYS.EDITED,
            payload: p as unknown as Record<string, unknown>,
        });
    }

    emitRemoved(tx: Prisma.TransactionClient, p: ReviewRemovedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW,
            aggregateId: p.reviewId,
            eventType: REVIEW_ROUTING_KEYS.REMOVED,
            payload: p as unknown as Record<string, unknown>,
        });
    }

    emitReplied(tx: Prisma.TransactionClient, p: ReviewRepliedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW,
            aggregateId: p.reviewId,
            eventType: REVIEW_ROUTING_KEYS.REPLIED,
            payload: p as unknown as Record<string, unknown>,
        });
    }

    emitFlagged(tx: Prisma.TransactionClient, p: ReviewFlaggedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW,
            aggregateId: p.reviewId,
            eventType: REVIEW_ROUTING_KEYS.FLAGGED,
            payload: p as unknown as Record<string, unknown>,
        });
    }

    emitStatusChanged(tx: Prisma.TransactionClient, p: ReviewStatusChangedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT_REVIEW,
            aggregateId: p.reviewId,
            eventType: REVIEW_ROUTING_KEYS.STATUS_CHANGED,
            payload: p as unknown as Record<string, unknown>,
        });
    }

    // aggregateType='Product' vì sự kiện này thay đổi Product (avg_rating/review_count),
    // không phải review row. Giúp downstream filter event theo aggregate nếu cần.
    emitAggregated(tx: Prisma.TransactionClient, p: RatingAggregatedPayload) {
        return this.outbox.writeEvent(tx, {
            aggregateType: OUTBOX_AGGREGATE_TYPES.PRODUCT,
            aggregateId: p.productId,
            eventType: REVIEW_ROUTING_KEYS.AGGREGATED,
            payload: p as unknown as Record<string, unknown>,
        });
    }
}
