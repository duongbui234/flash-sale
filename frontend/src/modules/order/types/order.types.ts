export type OrderStatus =
    | 'PENDING'
    | 'PAID'
    | 'PROCESSING'
    | 'SHIPPED'
    | 'DELIVERED'
    | 'COMPLETED'
    | 'CANCELLED'
    | 'REFUNDED';

export interface Order {
    id: string;
    orderNumber: string;
    groupId: string | null;
    shopId: string;
    shopName: string;
    subTotal: string;
    shippingFee: string;
    discount: string;
    totalPrice: string;
    currencyCode: string;
    status: OrderStatus;
    createdAt: string;
}

// Phạm vi list đơn — buyer xem đơn của chính mình, seller xem đơn của shop.
export type OrderListScope = 'buyer' | 'seller';

// Item thu gọn cho list view (chưa cần đầy đủ Order fields).
export interface OrderListItem {
    id: string;
    orderNumber: string;
    groupId: string | null;
    shopId: string;
    shopName: string;
    totalPrice: string;
    status: OrderStatus;
    createdAt: string;
    items?: Array<{ id: string; productImg: string | null; quantity: number }>;
}

export interface OrderListResponse<T = OrderListItem> {
    items: T[];
    nextCursor: string | null;
    hasMore: boolean;
}

// Item chi tiết trong đơn (dùng cho trang detail).
export interface OrderItem {
    id: string;
    skuId: string;
    skuInfo: { name?: string; attributes?: Record<string, unknown> } | null;
    productImg: string | null;
    price: string;
    quantity: number;
    // Phase 5.5 — BE enrich qua raw SQL join catalog.product_skus → products.
    productId?: string | null;
    productName?: string | null;
    skuAttributes?: Record<string, unknown> | null;
}

// Order detail — mở rộng từ list item, thêm thông tin giao hàng + items + version.
export interface OrderDetail extends OrderListItem {
    userId: string | null;
    subTotal: string;
    shippingFee: string;
    discount: string;
    currencyCode: string;
    shippingAddress: {
        recipientName: string;
        recipientPhone: string;
        provinceCode: string;
        districtCode: string;
        wardCode: string;
        addressLine: string;
        note?: string;
    };
    appliedCoupon: string | null;
    version: number;
    updatedAt: string;
    items: OrderItem[];
    deliveredAt?: string | null; // sẽ có sau slice B4
}

// Sự kiện chuyển trạng thái đơn — render trên timeline.
export interface OrderTimelineEvent {
    id: string;
    orderId: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    reason: string | null;
    changedBy: string;
    metadata: Record<string, unknown> | null;
    createdAt: string;
}

// Response của các endpoint chuyển trạng thái (confirm/ship/cancel/...).
export interface OrderTransitionResponse {
    orderId: string;
    fromStatus: OrderStatus;
    toStatus: OrderStatus;
    version: number;
}

// Đơn vị vận chuyển — khớp enum BE (PATCH /orders/:id/ship).
export type ShippingProvider = 'GHN' | 'GHTK' | 'VIETTEL_POST' | 'JT_EXPRESS';

// Payload seller submit khi bàn giao đơn cho carrier.
export interface ShipOrderPayload {
    trackingNumber: string;
    provider: ShippingProvider;
    note?: string;
}

// Response của endpoint confirm-delivered (buyer xác nhận đã nhận hàng).
export interface ConfirmDeliveredResponse {
    orderId: string;
    deliveredAt: string;
}

// Counts hiển thị trên stats banner đầu trang seller dashboard.
// shipped7d: số đơn SHIPPED có updatedAt trong 7 ngày gần nhất.
export interface SellerStats {
    paid: number;
    processing: number;
    shipped7d: number;
}
