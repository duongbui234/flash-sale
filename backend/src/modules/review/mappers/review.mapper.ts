import { ProductReview } from 'src/generated/prisma/client';
import { ReviewResponseDto } from '../dto/review-response.dto';

export function toReviewResponse(row: ProductReview): ReviewResponseDto {
    return {
        id: row.id,
        productId: row.productId,
        orderItemId: row.orderItemId,
        userId: row.userId,
        shopId: row.shopId,
        rating: row.rating,
        comment: row.comment,
        images: (row.images as string[]) ?? [],
        videoUrl: row.videoUrl,
        status: row.status,
        isVerified: row.isVerified,
        sellerReply: row.sellerReply,
        sellerReplyAt: row.sellerReplyAt ? row.sellerReplyAt.toISOString() : null,
        helpfulCount: row.helpfulCount,
        editedAt: row.editedAt ? row.editedAt.toISOString() : null,
        editCount: row.editCount,
        createdAt: row.createdAt.toISOString(),
    };
}
