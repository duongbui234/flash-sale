import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { LedgerChangeType, type Prisma } from 'src/generated/prisma/client';
import type { StockOperationParams, StockOperationResult } from './dto/stock-operation.dto';

// ============================================================================
// StockService — quản lý reserved_stock + total_stock + sold_count với
// InventoryLedger append-only audit.
//
// Mọi method nhận `tx: Prisma.TransactionClient` để chạy inside tx của caller
// (CheckoutService, OrderService.transition, StockReservationConsumer).
// Đảm bảo: business write (Order, Cart) + stock UPDATE + ledger INSERT atomic.
//
// Sorted-SKU lock — caller bắt buộc sort skuIds ASC trước khi loop reserve.
// Lý do: 2 cart [A,B] và [B,A] không sort sẽ deadlock. Postgres detect +
// rollback 1 nhưng storm rollback ở scale flash-sale là costly.
// ============================================================================

@Injectable()
export class StockService {
    private readonly logger = new Logger(StockService.name);

    /**
     * Reserve stock — conditional UPDATE atomic, throw nếu không đủ.
     * Idempotent qua ledger key — gọi lần 2 với cùng (orderId, skuId) sẽ skip ledger insert.
     */
    async reserveStock(tx: Prisma.TransactionClient, params: StockOperationParams): Promise<StockOperationResult> {
        const { skuId, qty, orderId, actorId, reason } = params;
        if (qty <= 0) throw new Error(`reserveStock: qty must be > 0, got ${qty}`);

        // Atomic CAS: chỉ tăng reserved_stock nếu (total - reserved) >= qty.
        // RETURNING để lấy balance sau khi UPDATE — dùng cho ledger.
        const updated = await tx.$queryRaw<Array<{ available_after: number }>>`
            UPDATE catalog.inventories
            SET reserved_stock = reserved_stock + ${qty},
                updated_at = NOW()
            WHERE sku_id = ${skuId}::uuid
              AND total_stock >= reserved_stock + ${qty}
            RETURNING (total_stock - reserved_stock) AS available_after
        `;

        if (updated.length === 0) {
            // 2 nguyên nhân: SKU không tồn tại HOẶC không đủ stock.
            // Throw ConflictException (HTTP 409) — caller sẽ map lên user-friendly message.
            throw new ConflictException({
                code: 'OUT_OF_STOCK',
                skuId,
                qty,
                message: `Insufficient stock for SKU ${skuId} (requested ${qty})`,
            });
        }

        const balanceAfter = Number(updated[0].available_after);

        // Insert ledger với idempotency key — consumer retry không double.
        const ledgerInserted = await this.appendLedger(tx, {
            skuId,
            changeType: LedgerChangeType.RESERVE,
            delta: -qty, // negative: trừ available
            balanceAfter,
            orderId,
            actorId,
            reason: reason ?? null,
        });

        return { balanceAfter, ledgerInserted };
    }

    /**
     * Release stock — trả lại reserved (vd order cancel/timeout).
     * GREATEST(reserved - qty, 0) phòng case business logic gọi sai amount.
     * Idempotent qua ledger key.
     */
    async releaseStock(tx: Prisma.TransactionClient, params: StockOperationParams): Promise<StockOperationResult> {
        const { skuId, qty, orderId, actorId, reason } = params;
        if (qty <= 0) throw new Error(`releaseStock: qty must be > 0, got ${qty}`);

        const updated = await tx.$queryRaw<Array<{ available_after: number }>>`
            UPDATE catalog.inventories
            SET reserved_stock = GREATEST(reserved_stock - ${qty}, 0),
                updated_at = NOW()
            WHERE sku_id = ${skuId}::uuid
            RETURNING (total_stock - reserved_stock) AS available_after
        `;

        if (updated.length === 0) {
            // SKU không tồn tại — không throw vì release thường là cleanup, không nên block flow.
            this.logger.warn(`releaseStock: SKU ${skuId} not found, skip`);
            return { balanceAfter: 0, ledgerInserted: false };
        }

        const balanceAfter = Number(updated[0].available_after);

        const ledgerInserted = await this.appendLedger(tx, {
            skuId,
            changeType: 'RELEASE',
            delta: qty, // positive: cộng available
            balanceAfter,
            orderId,
            actorId,
            reason: reason ?? null,
        });

        return { balanceAfter, ledgerInserted };
    }

    /**
     * Confirm sold — order completed: chuyển reserved → sold.
     * total_stock - qty, reserved_stock - qty, sold_count + qty.
     * Idempotent qua ledger key.
     *
     * Phase 5.9: cũng tăng sold_count trên ProductSku + Product (denorm aggregate)
     * — bọc trong block `if (ledgerInserted)` để retry không double-count.
     */
    async confirmSold(tx: Prisma.TransactionClient, params: StockOperationParams): Promise<StockOperationResult> {
        const { skuId, qty, orderId, actorId, reason } = params;
        if (qty <= 0) throw new Error(`confirmSold: qty must be > 0, got ${qty}`);

        // Conditional UPDATE: chỉ commit nếu reserved_stock >= qty (đã reserve trước đó).
        // Nếu reserved < qty → bug logic (gọi confirm mà chưa reserve) → throw.
        const updated = await tx.$queryRaw<Array<{ available_after: number }>>`
            UPDATE catalog.inventories
            SET total_stock = total_stock - ${qty},
                reserved_stock = reserved_stock - ${qty},
                updated_at = NOW()
            WHERE sku_id = ${skuId}::uuid
              AND reserved_stock >= ${qty}
            RETURNING (total_stock - reserved_stock) AS available_after
        `;

        if (updated.length === 0) {
            throw new ConflictException({
                code: 'INSUFFICIENT_RESERVED',
                skuId,
                qty,
                message: `Cannot confirm sold for SKU ${skuId}: reserved_stock < ${qty}`,
            });
        }

        const balanceAfter = Number(updated[0].available_after);

        const ledgerInserted = await this.appendLedger(tx, {
            skuId,
            changeType: LedgerChangeType.COMMIT,
            delta: -qty, // negative: trừ available (đã bán đứt)
            balanceAfter,
            orderId,
            actorId,
            reason: reason ?? null,
        });

        // Phase 5.9: incremental sold_count cho sort "Bán chạy" + facet ở Phase 11.
        // Gate qua `ledgerInserted` để skip retry — appendLedger ON CONFLICT DO NOTHING
        // trả false khi ledger key đã tồn tại (cùng orderId+skuId+COMMIT). Same-tx UPDATE
        // ledger + soldCount → atomic; consumer retry sẽ thấy ledger duplicate và skip cả 2.
        if (ledgerInserted) {
            // 1 round-trip UPDATE: tăng ProductSku.sold_count + bóc productId ngay từ RETURNING
            // để pass sang aggregate Product.sold_count, tránh extra SELECT.
            const skuRow = await tx.productSku.update({
                where: { id: skuId },
                data: { soldCount: { increment: qty } },
                select: { productId: true },
            });
            await tx.product.update({
                where: { id: skuRow.productId },
                data: { soldCount: { increment: qty } },
            });
        }

        return { balanceAfter, ledgerInserted };
    }

    // ─── Private helpers ────────────────────────────────────────────

    /**
     * Insert vào inventory_ledger với idempotency key sha256(orderId + skuId + changeType).
     * ON CONFLICT DO NOTHING — consumer retry không double.
     * Trả true nếu insert mới, false nếu duplicate (đã xử lý).
     */
    private async appendLedger(
        tx: Prisma.TransactionClient,
        params: {
            skuId: string;
            changeType: LedgerChangeType;
            delta: number;
            balanceAfter: number;
            orderId: string;
            actorId: string;
            reason: string | null;
        },
    ): Promise<boolean> {
        const idempotencyKey = createHash('sha256')
            .update(`${params.orderId}:${params.skuId}:${params.changeType}`)
            .digest('hex');

        const inserted = await tx.$queryRaw<Array<{ id: bigint }>>`
            INSERT INTO catalog.inventory_ledger (
                sku_id, change_type, delta, balance_after,
                order_id, actor_id, reason, idempotency_key
            )
            VALUES (
                ${params.skuId}::uuid,
                ${params.changeType}::"catalog"."LedgerChangeType",
                ${params.delta},
                ${params.balanceAfter},
                ${params.orderId}::uuid,
                ${params.actorId},
                ${params.reason},
                ${idempotencyKey}
            )
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING id
        `;

        return inserted.length > 0;
    }
}
