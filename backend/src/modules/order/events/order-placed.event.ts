// ============================================================================
// OrderPlacedEvent — emit khi checkout tạo Order PENDING thành công.
//
// Khác OrderTransitionedEvent: event này fire 1 lần lúc tạo (state PENDING),
// không phải mọi transition. Saga subscribe để START SagaState lifecycle.
// ============================================================================

export class OrderPlacedEvent {
    constructor(
        public readonly payload: {
            orderId: string;
            orderNumber: string;
            groupId: string | null;
            userId: string;
            shopId: string;
            shopName: string;
            totalPrice: string; // Decimal serialized
            currencyCode: string;
            items: Array<{ skuId: string; qty: number }>;
            occurredAt: Date;
        },
    ) {}
}
