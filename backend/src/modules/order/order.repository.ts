import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import type { OrderStatus, Prisma } from 'src/generated/prisma/client';

// ============================================================================
// OrderRepository — Prisma queries thuần. Service layer (OrderService) gọi
// repo, không truy cập Prisma trực tiếp ngoại trừ tx-bound operations.
//
// Cursor pagination: composite (createdAt, id) chống tie-break khi nhiều order
// cùng millisecond. Pattern Phase 5.7.
// ============================================================================

interface CursorPaginationParams {
    cursor?: { id: string; createdAt: Date } | null;
    limit: number;
    /** Single-status filter. Nếu `statuses` có giá trị thì `statuses` ưu tiên. */
    status?: OrderStatus;
    /** Multi-status filter (OR). Dùng cho buyer tab "Đang xử lý" = PAID + PROCESSING. */
    statuses?: OrderStatus[];
    groupId?: string;
}

@Injectable()
export class OrderRepository {
    constructor(private readonly prisma: PrismaService) {}

    /** Find order với items + (optional) statusHistories. */
    async findOneWithItems(orderId: string, includeHistories = false) {
        return this.prisma.order.findUnique({
            where: { id: orderId },
            include: {
                items: true,
                statusHistories: includeHistories ? { orderBy: { createdAt: 'asc' } } : false,
            },
        });
    }

    /**
     * Batch-resolve product metadata for given SKU UUIDs (cross-schema soft FK).
     * Returns: productId + product name + variant attributes (JSON) per SKU.
     * Used by getOrder để enrich items với info đủ render UI (Phase 5.5).
     */
    async resolveSkuMeta(
        skuIds: string[],
    ): Promise<Map<string, { productId: string; productName: string; attributes: unknown }>> {
        if (skuIds.length === 0) return new Map();
        const rows = await this.prisma.$queryRaw<
            Array<{ sku_id: string; product_id: string; product_name: string; attributes: unknown }>
        >`
            SELECT
                ps.id          AS sku_id,
                ps.product_id  AS product_id,
                p.name         AS product_name,
                ps.attributes  AS attributes
            FROM catalog.product_skus ps
            JOIN catalog.products p ON p.id = ps.product_id
            WHERE ps.id = ANY(${skuIds}::uuid[])
        `;
        return new Map(
            rows.map((r) => [
                r.sku_id,
                { productId: r.product_id, productName: r.product_name, attributes: r.attributes },
            ]),
        );
    }

    /** Find order trong tx (cho transition() — đọc current version). */
    async findOneInTx(tx: Prisma.TransactionClient, orderId: string) {
        return tx.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                orderNumber: true,
                status: true,
                version: true,
                userId: true,
                shopId: true,
                items: { select: { skuId: true, quantity: true, skuInfo: true } },
            },
        });
    }

    /** Cursor pagination buyer's orders. */
    async findByUserCursor(userId: string, params: CursorPaginationParams) {
        const statusFilter = params.statuses?.length
            ? { status: { in: params.statuses } }
            : params.status
              ? { status: params.status }
              : {};
        const where: Prisma.OrderWhereInput = {
            userId,
            ...statusFilter,
            ...(params.groupId ? { groupId: params.groupId } : {}),
        };

        // Composite cursor (createdAt, id) — phá tie-break.
        // OR pattern: rows older than cursor.createdAt OR same createdAt + smaller id.
        if (params.cursor) {
            where.OR = [
                { createdAt: { lt: params.cursor.createdAt } },
                {
                    AND: [{ createdAt: params.cursor.createdAt }, { id: { lt: params.cursor.id } }],
                },
            ];
        }

        const items = await this.prisma.order.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1, // +1 để detect hasMore
            include: { items: true },
        });

        const hasMore = items.length > params.limit;
        const data = hasMore ? items.slice(0, params.limit) : items;
        const nextCursor =
            hasMore && data.length > 0
                ? { id: data[data.length - 1].id, createdAt: data[data.length - 1].createdAt }
                : null;

        return { data, hasMore, nextCursor };
    }

    /** Cursor pagination seller's orders by shop. */
    async findByShopCursor(shopId: string, params: CursorPaginationParams) {
        const statusFilter = params.statuses?.length
            ? { status: { in: params.statuses } }
            : params.status
              ? { status: params.status }
              : {};
        const where: Prisma.OrderWhereInput = {
            shopId,
            ...statusFilter,
        };

        if (params.cursor) {
            where.OR = [
                { createdAt: { lt: params.cursor.createdAt } },
                {
                    AND: [{ createdAt: params.cursor.createdAt }, { id: { lt: params.cursor.id } }],
                },
            ];
        }

        const items = await this.prisma.order.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: params.limit + 1,
            include: { items: true },
        });

        const hasMore = items.length > params.limit;
        const data = hasMore ? items.slice(0, params.limit) : items;
        const nextCursor =
            hasMore && data.length > 0
                ? { id: data[data.length - 1].id, createdAt: data[data.length - 1].createdAt }
                : null;

        return { data, hasMore, nextCursor };
    }

    /** Resolve ownerId → shopId rồi delegate findByShopCursor. Empty list nếu user không có shop. */
    async findManyByShopOwner(ownerId: string, params: CursorPaginationParams) {
        const shop = await this.prisma.shop.findUnique({
            where: { ownerId },
            select: { id: true },
        });
        if (!shop) return { data: [], hasMore: false, nextCursor: null };
        return this.findByShopCursor(shop.id, params);
    }

    /** Timeline — list status transitions sorted by createdAt. */
    async findTimelineByOrderId(orderId: string) {
        return this.prisma.orderStatusHistory.findMany({
            where: { orderId },
            orderBy: { createdAt: 'asc' },
        });
    }
}
