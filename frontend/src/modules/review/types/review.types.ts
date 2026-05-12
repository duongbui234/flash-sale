// Phase 5.5 — Product Reviews module types.
// Khớp 1-1 với backend ReviewResponseDto + ReviewListResponseDto.

export type ReviewStatus = 'PUBLISHED' | 'FLAGGED' | 'HIDDEN' | 'REMOVED';
export type ReviewSort = 'recent' | 'helpful' | 'highest' | 'lowest';

export interface Review {
    id: string;
    productId: string;
    orderItemId: string;
    userId: string;
    shopId: string;
    rating: number;
    comment: string | null;
    images: string[];
    videoUrl: string | null;
    status: ReviewStatus;
    isVerified: boolean;
    sellerReply: string | null;
    sellerReplyAt: string | null;
    helpfulCount: number;
    editedAt: string | null;
    editCount: number;
    createdAt: string;
}

export interface ReviewListPage {
    items: Review[];
    nextCursor: string | null;
}

export interface ProductRating {
    avgRating: number | null;
    reviewCount: number;
    starDistribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}

export interface CreateReviewInput {
    orderItemId: string;
    rating: number;
    comment?: string;
    images?: string[];
    videoUrl?: string;
}

export type UpdateReviewInput = Omit<Partial<CreateReviewInput>, 'orderItemId'>;

export interface ReviewFilter {
    rating?: number;
    hasMedia?: boolean;
    hasReply?: boolean;
    sort?: ReviewSort;
}
