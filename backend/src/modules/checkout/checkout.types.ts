import { Order, OrderItem } from 'src/generated/prisma/client';

export type OrderWithItems = Order & { items: OrderItem[] };

export interface CheckoutResult {
    /** UUID gom N orders cùng 1 lượt thanh toán */
    groupId: string;
    /** N orders (1 per shop) */
    orders: OrderWithItems[];
    /** Decimal-as-string, sum totalPrice của tất cả orders */
    totalAmount: string;
}
