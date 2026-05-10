export type NotificationType =
    | 'ORDER_PLACED'
    | 'ORDER_PAID'
    | 'ORDER_SHIPPED'
    | 'ORDER_DELIVERED'
    | 'ORDER_CANCELLED'
    | 'PAYMENT_FAILED'
    | 'REFUND_REQUESTED'
    | 'REFUND_APPROVED'
    | 'SELLER_APPLICATION_APPROVED'
    | 'SELLER_APPLICATION_REJECTED'
    | 'SELLER_NEW_ORDER'
    | 'FLASH_SALE_REMINDER'
    | 'FLASH_SALE_CHECKOUT_READY'
    | 'REVIEW_REMINDER';

export type NotificationChannel = 'IN_APP' | 'EMAIL' | 'SOCKET';

export interface Notification {
    id: string;
    type: NotificationType;
    title: string;
    body: string;
    metadata: Record<string, unknown> & { link?: string };
    isRead: boolean;
    readAt: string | null;
    createdAt: string;
}

export interface NotificationPage {
    items: Notification[];
    nextCursor: string | null;
    unreadCount: number;
}
