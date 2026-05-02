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
