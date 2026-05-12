import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type {
    CreateReviewInput,
    Review,
    ReviewFilter,
    ReviewListPage,
    UpdateReviewInput,
} from '../types/review.types';

// apiClient interceptor đã unwrap AxiosResponse → trả thẳng envelope ResponseDto<T>.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

interface ListArgs extends ReviewFilter {
    cursor?: string;
    limit?: number;
}

export const reviewService = {
    // Public — list PUBLISHED reviews cho 1 product (cursor + filter).
    listByProduct: (productId: string, args: ListArgs = {}): Promise<ReviewListPage> =>
        unwrap(apiClient.get(`/products/${productId}/reviews`, { params: args })),

    // Buyer scope — list reviews của chính user.
    listMine: (args: ListArgs = {}): Promise<ReviewListPage> =>
        unwrap(apiClient.get('/reviews/me', { params: args })),

    // Tạo review — Idempotency-Key bắt buộc (3/hour rate limit).
    create: (input: CreateReviewInput, idempotencyKey: string): Promise<Review> =>
        unwrap(
            apiClient.post('/reviews', input, {
                headers: { 'Idempotency-Key': idempotencyKey },
            }),
        ),

    // Edit own review (24h window, max 3 lần).
    update: (id: string, input: UpdateReviewInput): Promise<Review> =>
        unwrap(apiClient.patch(`/reviews/${id}`, input)),

    // Soft-delete — 204 no body, interceptor vẫn return undefined.
    softDelete: (id: string): Promise<void> =>
        apiClient.delete(`/reviews/${id}`).then(() => undefined),

    // Toggle helpful vote — endpoint return { voted, helpfulCount } trong envelope.
    toggleVote: (id: string): Promise<{ voted: boolean; helpfulCount: number }> =>
        unwrap(apiClient.post(`/reviews/${id}/votes`)),

    // Explicit unvote.
    unvote: (id: string): Promise<{ helpfulCount: number }> =>
        unwrap(apiClient.delete(`/reviews/${id}/votes`)),

    // Báo cáo review — 204 no body. 5/day/user rate limit.
    report: (id: string, reason: string, detail?: string): Promise<void> =>
        apiClient.post(`/reviews/${id}/reports`, { reason, detail }).then(() => undefined),

    // Seller — list reviews thuộc các shop của user hiện tại.
    listShop: (args: ListArgs = {}): Promise<ReviewListPage> =>
        unwrap(apiClient.get('/seller/reviews', { params: args })),

    // Seller phản hồi review (one-shot).
    sellerReply: (id: string, reply: string): Promise<Review> =>
        unwrap(apiClient.patch(`/seller/reviews/${id}/reply`, { reply })),

    // Admin moderation queue — FLAGGED reviews.
    adminQueue: (args: ListArgs = {}): Promise<ReviewListPage> =>
        unwrap(apiClient.get('/admin/reviews/queue', { params: args })),

    // Admin chuyển status PUBLISHED ↔ HIDDEN.
    moderate: (id: string, status: 'PUBLISHED' | 'HIDDEN'): Promise<Review> =>
        unwrap(apiClient.patch(`/admin/reviews/${id}/status`, { status })),
};
