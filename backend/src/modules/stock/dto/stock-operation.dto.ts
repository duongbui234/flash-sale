// ============================================================================
// Stock operation params — internal interface, KHÔNG phải HTTP DTO.
// Không cần class-validator vì caller (CheckoutService, OrderService, Consumer)
// đã validate ở layer trên.
// ============================================================================

export interface StockOperationParams {
    /** UUID v7 của ProductSku — bắt buộc @db.Uuid format. */
    skuId: string;

    /** Số lượng — phải > 0. Caller validate. */
    qty: number;

    /** UUID v7 của Order context — dùng để hash idempotencyKey. */
    orderId: string;

    /** userId UUID hoặc literal "SYSTEM" — ai trigger operation. */
    actorId: string;

    /** Tuỳ chọn — reason cho audit (vd "auto-cancel-timeout"). */
    reason?: string;
}

export interface StockOperationResult {
    /** Available stock = total - reserved sau khi op chạy xong. */
    balanceAfter: number;

    /** True nếu ledger row được insert mới. False nếu duplicate (consumer retry — đã xử lý). */
    ledgerInserted: boolean;
}
