import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';
import { FLASH_SALE_NOTIFICATION_ROUTING_KEYS } from 'src/modules/flash-sale/constants/flash-sale-events';
import { ORDER_ROUTING_KEYS } from 'src/modules/order/constants/order-events';
import { PAYMENT_ROUTING_KEYS } from 'src/modules/payment/constants/payment-events';
import { REFUND_ROUTING_KEYS } from 'src/modules/refund/constants/refund-events';
import { REVIEW_ROUTING_KEYS } from 'src/modules/review/constants/review-events';
import { SELLER_APPLICATION_ROUTING_KEYS } from 'src/modules/seller-application/constants/seller-application-events';

/**
 * Payload event domain — loose shape (publisher-defined, không strongly-typed cross-module).
 * Mỗi spec function tự cast property cần thiết về kiểu cụ thể.
 */
export type EventPayload = Record<string, unknown>;

export interface NotificationSpec {
    type: NotificationType;
    channels: NotificationChannel[];
    recipient: (payload: EventPayload) => string | string[] | undefined;
    template: string;
    templateData?: (payload: EventPayload) => Record<string, unknown>;
    metadata?: (payload: EventPayload) => Record<string, unknown>;
}

/** Helper truy cập property theo key + cast cứng cho spec function. */
const str = (p: EventPayload, k: string): string | undefined => {
    const v = p[k];
    return typeof v === 'string' ? v : undefined;
};

const arr = (p: EventPayload, k: string): string[] => {
    const v = p[k];
    return Array.isArray(v) ? (v as string[]) : [];
};

const any = (p: EventPayload, k: string): unknown => p[k];

export const NOTIFICATION_ROUTING_KEYS = [
    ORDER_ROUTING_KEYS.PLACED,
    ORDER_ROUTING_KEYS.PAID,
    ORDER_ROUTING_KEYS.SHIPPED,
    ORDER_ROUTING_KEYS.DELIVERED,
    ORDER_ROUTING_KEYS.CANCELLED,
    PAYMENT_ROUTING_KEYS.FAILED,
    REFUND_ROUTING_KEYS.REQUESTED,
    REFUND_ROUTING_KEYS.APPROVED,
    SELLER_APPLICATION_ROUTING_KEYS.APPROVED,
    SELLER_APPLICATION_ROUTING_KEYS.REJECTED,
    FLASH_SALE_NOTIFICATION_ROUTING_KEYS.CHECKOUT_READY,
    FLASH_SALE_NOTIFICATION_ROUTING_KEYS.REMINDER,
];

export const REVIEW_NOTIFICATION_ROUTING_KEYS = [
    REVIEW_ROUTING_KEYS.CREATED,
    REVIEW_ROUTING_KEYS.REPLIED,
    REVIEW_ROUTING_KEYS.FLAGGED,
];

export const EVENT_NOTIFICATION_MAP: Record<string, NotificationSpec[]> = {
    [ORDER_ROUTING_KEYS.PLACED]: [
        {
            type: 'ORDER_PLACED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            // Fallback `userId` cho payload từ CheckoutService (publisher hiện tại dùng `userId`).
            recipient: (p) => str(p, 'buyerId') ?? str(p, 'userId'),
            template: 'order-placed',
            templateData: (p) => ({
                orderId: str(p, 'orderId'),
                // Publisher CheckoutService chưa expose orderNumber → fallback orderId (UUID) để template không render rỗng.
                orderNumber: str(p, 'orderNumber') ?? str(p, 'orderId'),
                // CheckoutService publish field `totalPrice` (string Decimal); plan dùng `total`.
                total: any(p, 'total') ?? any(p, 'totalPrice'),
                buyerName: str(p, 'buyerName') ?? 'bạn',
            }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
        {
            type: 'SELLER_NEW_ORDER',
            channels: ['IN_APP', 'SOCKET'],
            // Publisher hiện tại publish 1 event/shop với `shopId` thay vì `sellerIds[]`. Recipient cần seller userId.
            // V1: chưa resolve được seller userId từ shopId → recipient trả [] để defensive guard skip với log.
            // Fix proper: publisher cần thêm `sellerIds` HOẶC consumer query DB từ shopId. Defer Phase 10.x.
            recipient: (p) => arr(p, 'sellerIds'),
            template: 'seller-new-order',
            templateData: (p) => ({
                orderNumber: str(p, 'orderNumber') ?? str(p, 'orderId'),
                total: any(p, 'total') ?? any(p, 'totalPrice'),
            }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/seller/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    [ORDER_ROUTING_KEYS.PAID]: [
        {
            type: 'ORDER_PAID',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-paid',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), total: any(p, 'total') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    [ORDER_ROUTING_KEYS.SHIPPED]: [
        {
            type: 'ORDER_SHIPPED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-shipped',
            templateData: (p) => ({
                orderId: str(p, 'orderId'),
                orderNumber: str(p, 'orderNumber'),
                trackingNumber: str(p, 'trackingNumber'),
                estimatedAt: any(p, 'estimatedAt'),
            }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    [ORDER_ROUTING_KEYS.DELIVERED]: [
        {
            type: 'ORDER_DELIVERED',
            channels: ['IN_APP', 'SOCKET'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-delivered',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    [ORDER_ROUTING_KEYS.CANCELLED]: [
        {
            type: 'ORDER_CANCELLED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-cancelled',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), reason: str(p, 'reason') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    [PAYMENT_ROUTING_KEYS.FAILED]: [
        {
            type: 'PAYMENT_FAILED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'payment-failed',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), errorMessage: str(p, 'errorMessage') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    [REFUND_ROUTING_KEYS.REQUESTED]: [
        {
            type: 'REFUND_REQUESTED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => arr(p, 'sellerIds'),
            template: 'refund-requested',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), reason: str(p, 'reason') }),
            metadata: (p) => ({
                refundId: str(p, 'refundId') ?? str(p, 'refundRequestId'),
                link: `/seller/refunds/${str(p, 'refundId') ?? str(p, 'refundRequestId') ?? ''}`,
            }),
        },
    ],
    [REFUND_ROUTING_KEYS.APPROVED]: [
        {
            type: 'REFUND_APPROVED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'refund-approved',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), amount: any(p, 'amount') }),
            metadata: (p) => ({
                refundId: str(p, 'refundId') ?? str(p, 'refundRequestId'),
                link: `/orders/${str(p, 'orderId') ?? ''}`,
            }),
        },
    ],
    [SELLER_APPLICATION_ROUTING_KEYS.APPROVED]: [
        {
            type: 'SELLER_APPLICATION_APPROVED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'userId'),
            template: 'seller-application-approved',
            templateData: (p) => ({ shopName: str(p, 'shopName') }),
            metadata: (p) => ({ applicationId: str(p, 'applicationId'), link: `/seller/dashboard` }),
        },
    ],
    [SELLER_APPLICATION_ROUTING_KEYS.REJECTED]: [
        {
            type: 'SELLER_APPLICATION_REJECTED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'userId'),
            template: 'seller-application-rejected',
            templateData: (p) => ({ shopName: str(p, 'shopName'), reason: str(p, 'reason') }),
            metadata: (p) => ({ applicationId: str(p, 'applicationId'), link: `/seller/apply` }),
        },
    ],
    [FLASH_SALE_NOTIFICATION_ROUTING_KEYS.REMINDER]: [
        {
            type: 'FLASH_SALE_REMINDER',
            channels: ['IN_APP', 'SOCKET'],
            recipient: (p) => arr(p, 'userIds'),
            template: 'flash-sale-reminder',
            templateData: (p) => ({ campaignName: str(p, 'campaignName'), startsAt: any(p, 'startsAt') }),
            metadata: (p) => ({ campaignId: str(p, 'campaignId'), link: `/flash-sale/${str(p, 'campaignId') ?? ''}` }),
        },
    ],
    [FLASH_SALE_NOTIFICATION_ROUTING_KEYS.CHECKOUT_READY]: [
        {
            type: 'FLASH_SALE_CHECKOUT_READY',
            channels: ['SOCKET'],
            recipient: (p) => str(p, 'userId'),
            template: 'flash-sale-checkout-ready',
            templateData: (p) => ({ campaignName: str(p, 'campaignName'), expiresAt: any(p, 'expiresAt') }),
            metadata: (p) => ({
                campaignId: str(p, 'campaignId'),
                link: `/flash-sale/${str(p, 'campaignId') ?? ''}/checkout`,
            }),
        },
    ],
    // ───────────── Phase 5.5 Slice 7 — Review lifecycle notifications ─────────────
    //
    // Recipient resolver constraints:
    //   `(payload) => string | string[] | undefined` — SYNC, không thể query DB.
    //   Nên publisher PHẢI bỏ sellerOwnerId/adminIds vào payload để resolver có gì xài.
    //
    // Gaps đã biết (Phase 10.x follow-up):
    //   - `review.created` payload (ReviewCreatedPayload) hiện chỉ có shopId — không có
    //     sellerOwnerId → resolver dưới fallback `[]` → consumer defensive skip với log.
    //     Fix proper: ReviewService.create() query shops.owner_id và đính kèm payload
    //     trước khi emitCreated, HOẶC NotificationDispatchConsumer query DB từ shopId.
    //   - `review.flagged` không có cơ chế broadcast theo role: hiện trả `[]` luôn →
    //     consumer skip. Admin queue UI vẫn refresh được qua GET /admin/reviews (poll).
    [REVIEW_ROUTING_KEYS.CREATED]: [
        {
            type: 'REVIEW_CREATED_SELLER',
            channels: ['IN_APP', 'SOCKET'],
            // ReviewCreatedPayload publisher chưa expose `sellerOwnerId` — fallback `[]`
            // để consumer defensive skip (mirror seller-new-order pattern ở trên).
            recipient: (p) => str(p, 'sellerOwnerId') ?? [],
            template: 'review-created-seller',
            templateData: (p) => ({
                rating: any(p, 'rating'),
                comment: str(p, 'comment'),
                productId: str(p, 'productId'),
            }),
            metadata: (p) => ({
                reviewId: str(p, 'reviewId'),
                productId: str(p, 'productId'),
                link: `/seller/reviews/${str(p, 'reviewId') ?? ''}`,
            }),
        },
    ],
    [REVIEW_ROUTING_KEYS.REPLIED]: [
        {
            type: 'REVIEW_REPLIED_BUYER',
            channels: ['IN_APP', 'SOCKET'],
            // ReviewRepliedPayload có `userId` = buyer (xem dispatcher.emitReplied call site).
            recipient: (p) => str(p, 'userId'),
            template: 'review-replied-buyer',
            templateData: (p) => ({
                productId: str(p, 'productId'),
                productName: str(p, 'productName') ?? '',
            }),
            metadata: (p) => ({
                reviewId: str(p, 'reviewId'),
                productId: str(p, 'productId'),
                link: `/reviews/${str(p, 'reviewId') ?? ''}`,
            }),
        },
    ],
    [REVIEW_ROUTING_KEYS.FLAGGED]: [
        {
            type: 'REVIEW_FLAGGED_ADMIN',
            channels: ['IN_APP'],
            // Resolver SYNC không lookup được "all admin userIds". Publisher cũng không
            // có sẵn `adminIds[]`. → fallback `[]` → defensive skip.
            // Phase 10.x: thêm SocketDispatcher.broadcastToRole('ADMIN', payload) +
            // sửa shape NotificationSpec.recipient để support `{ role }` return.
            recipient: () => [],
            template: 'review-flagged-admin',
            templateData: (p) => ({
                reason: str(p, 'reason') ?? 'unknown',
                reviewId: str(p, 'reviewId'),
            }),
            metadata: (p) => ({
                reviewId: str(p, 'reviewId'),
                productId: str(p, 'productId'),
                link: `/admin/reviews/queue`,
            }),
        },
    ],
};
