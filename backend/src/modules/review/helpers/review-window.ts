import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrderStatus, RefundRequestStatus } from 'src/generated/prisma/client';

const REVIEW_WINDOW_DAYS = 30;
const EDIT_WINDOW_HOURS = 24;
const MAX_EDIT_COUNT = 3;

export interface OrderItemContext {
    orderItemId: string;
    orderId: string;
    productId: string;
    shopId: string;
    orderUserId: string;
    orderStatus: OrderStatus;
    completedAt: Date | null;
    refundStatus: RefundRequestStatus | null;
}

export function assertReviewable(ctx: OrderItemContext | null, currentUserId: string): void {
    if (!ctx) throw new NotFoundException('Không tìm thấy mục đơn hàng');
    if (ctx.orderUserId !== currentUserId) {
        throw new ForbiddenException('Bạn không sở hữu đơn hàng này');
    }
    if (ctx.orderStatus !== OrderStatus.COMPLETED) {
        throw new BadRequestException('Đơn hàng phải đã hoàn tất mới được đánh giá');
    }
    if (!ctx.completedAt) {
        throw new BadRequestException('Đơn hàng thiếu mốc thời gian hoàn tất');
    }
    const ageMs = Date.now() - ctx.completedAt.getTime();
    if (ageMs > REVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
        throw new BadRequestException(`Đã quá ${REVIEW_WINDOW_DAYS} ngày kể từ khi hoàn tất`);
    }
    if (ctx.refundStatus === RefundRequestStatus.APPROVED) {
        throw new BadRequestException('Sản phẩm đã được hoàn tiền, không thể đánh giá');
    }
}

export function assertEditable(createdAt: Date, editCount: number): void {
    const ageMs = Date.now() - createdAt.getTime();
    if (ageMs > EDIT_WINDOW_HOURS * 60 * 60 * 1000) {
        throw new BadRequestException(`Chỉ được chỉnh sửa trong ${EDIT_WINDOW_HOURS} giờ đầu`);
    }
    if (editCount >= MAX_EDIT_COUNT) {
        throw new BadRequestException(`Đã chỉnh sửa tối đa ${MAX_EDIT_COUNT} lần`);
    }
}

export const REVIEW_LIMITS = {
    REVIEW_WINDOW_DAYS,
    EDIT_WINDOW_HOURS,
    MAX_EDIT_COUNT,
    MAX_IMAGES: 9,
    MAX_VIDEO_BYTES: 50 * 1024 * 1024,
};
