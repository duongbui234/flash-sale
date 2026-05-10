import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';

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

export const EVENT_NOTIFICATION_MAP: Record<string, NotificationSpec[]> = {
    'order.placed': [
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
    'order.paid': [
        {
            type: 'ORDER_PAID',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-paid',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), total: any(p, 'total') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    'order.shipped': [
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
    'order.delivered': [
        {
            type: 'ORDER_DELIVERED',
            channels: ['IN_APP', 'SOCKET'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-delivered',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    'order.cancelled': [
        {
            type: 'ORDER_CANCELLED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'order-cancelled',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), reason: str(p, 'reason') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    'payment.failed': [
        {
            type: 'PAYMENT_FAILED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'buyerId'),
            template: 'payment-failed',
            templateData: (p) => ({ orderNumber: str(p, 'orderNumber'), errorMessage: str(p, 'errorMessage') }),
            metadata: (p) => ({ orderId: str(p, 'orderId'), link: `/orders/${str(p, 'orderId') ?? ''}` }),
        },
    ],
    'refund.requested': [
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
    'refund.approved': [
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
    'seller.application.approved': [
        {
            type: 'SELLER_APPLICATION_APPROVED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'userId'),
            template: 'seller-application-approved',
            templateData: (p) => ({ shopName: str(p, 'shopName') }),
            metadata: (p) => ({ applicationId: str(p, 'applicationId'), link: `/seller/dashboard` }),
        },
    ],
    'seller.application.rejected': [
        {
            type: 'SELLER_APPLICATION_REJECTED',
            channels: ['IN_APP', 'SOCKET', 'EMAIL'],
            recipient: (p) => str(p, 'userId'),
            template: 'seller-application-rejected',
            templateData: (p) => ({ shopName: str(p, 'shopName'), reason: str(p, 'reason') }),
            metadata: (p) => ({ applicationId: str(p, 'applicationId'), link: `/seller/apply` }),
        },
    ],
    'flash_sale.reminder': [
        {
            type: 'FLASH_SALE_REMINDER',
            channels: ['IN_APP', 'SOCKET'],
            recipient: (p) => arr(p, 'userIds'),
            template: 'flash-sale-reminder',
            templateData: (p) => ({ campaignName: str(p, 'campaignName'), startsAt: any(p, 'startsAt') }),
            metadata: (p) => ({ campaignId: str(p, 'campaignId'), link: `/flash-sale/${str(p, 'campaignId') ?? ''}` }),
        },
    ],
    'flash_sale.checkout_ready': [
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
};
