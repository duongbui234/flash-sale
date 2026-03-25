// Định nghĩa Object và khoá cứng bằng 'as const' (Readonly 100%)
export const OrderStatus = {
    PENDING: 'PENDING',
    PAID: 'PAID',
    PROCESSING: 'PROCESSING',
    SHIPPED: 'SHIPPED',
    COMPLETED: 'COMPLETED',
    CANCELLED: 'CANCELLED',
    REFUNDED: 'REFUNDED',
} as const;

// Đây là dòng "Niệm Thần Chú" đẳng cấp nhất của hệ sinh thái TS:
// Trích xuất thành Type ('PENDING' | 'PAID' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED')
export type OrderStatusType = (typeof OrderStatus)[keyof typeof OrderStatus];
