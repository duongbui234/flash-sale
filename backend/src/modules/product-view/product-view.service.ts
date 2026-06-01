import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { buildProductViewSelectSQL } from './helpers/product-view-sql';

@Injectable()
export class ProductViewService {
    private readonly logger = new Logger(ProductViewService.name);

    constructor(private readonly prisma: PrismaService) {}

    /** Idempotent UPSERT 1 row. INSERT … ON CONFLICT (id) DO UPDATE.
     *  Phase 11.5: thêm slug, description, thumbnail_url, sold_count,
     *  sku_attributes, category_path vào INSERT + ON CONFLICT SET.
     *
     *  `tx` optional — nếu được truyền (vd từ ProductViewConsumer.dispatch tx),
     *  chạy inside tx của caller để atomic với outbox emit `product-view.updated`.
     *  Nếu null → fallback global prisma (legacy call site: rebuildAll). */
    async rebuild(productId: string, tx?: Prisma.TransactionClient): Promise<void> {
        const selectSQL = buildProductViewSelectSQL(true);
        const executor = tx ?? this.prisma;
        // @safe-sql: SQL string built by buildProductViewSelectSQL helper (no user-supplied identifiers); productId passed as parameter
        await executor.$executeRawUnsafe(
            `INSERT INTO catalog.product_view (
                id, name, status, deleted, shop_id, shop_name, category_id,
                min_price, max_price, total_stock, sku_count,
                avg_rating, review_count,
                is_flash_sale, flash_sale_price, flash_sale_stock,
                slug, description, sold_count,
                thumbnail_url, sku_attributes, category_path,
                created_at, updated_at, viewed_at
             )
             ${selectSQL}
             ON CONFLICT (id) DO UPDATE SET
                name             = EXCLUDED.name,
                status           = EXCLUDED.status,
                deleted          = EXCLUDED.deleted,
                shop_id          = EXCLUDED.shop_id,
                shop_name        = EXCLUDED.shop_name,
                category_id      = EXCLUDED.category_id,
                min_price        = EXCLUDED.min_price,
                max_price        = EXCLUDED.max_price,
                total_stock      = EXCLUDED.total_stock,
                sku_count        = EXCLUDED.sku_count,
                avg_rating       = EXCLUDED.avg_rating,
                review_count     = EXCLUDED.review_count,
                is_flash_sale    = EXCLUDED.is_flash_sale,
                flash_sale_price = EXCLUDED.flash_sale_price,
                flash_sale_stock = EXCLUDED.flash_sale_stock,
                slug             = EXCLUDED.slug,
                description      = EXCLUDED.description,
                sold_count       = EXCLUDED.sold_count,
                thumbnail_url    = EXCLUDED.thumbnail_url,
                sku_attributes   = EXCLUDED.sku_attributes,
                category_path    = EXCLUDED.category_path,
                updated_at       = EXCLUDED.updated_at,
                viewed_at        = NOW();`,
            productId,
        );
    }

    /** Batch rebuild cho CLI backfill / repair. */
    async rebuildAll(batchSize = 200): Promise<{ rebuilt: number; failed: number }> {
        let cursor: string | null = null;
        let rebuilt = 0;
        let failed = 0;

        while (true) {
            const rows: Array<{ id: string }> = cursor
                ? await this.prisma.$queryRaw`
                    SELECT id::text FROM catalog.products
                    WHERE deleted = 0 AND id > ${cursor}::uuid
                    ORDER BY id ASC LIMIT ${batchSize}
                  `
                : await this.prisma.$queryRaw`
                    SELECT id::text FROM catalog.products
                    WHERE deleted = 0
                    ORDER BY id ASC LIMIT ${batchSize}
                  `;
            if (rows.length === 0) break;

            for (const r of rows) {
                try {
                    await this.rebuild(r.id);
                    rebuilt++;
                } catch (e) {
                    failed++;
                    this.logger.warn(`rebuild failed for ${r.id}: ${String(e)}`);
                }
            }
            cursor = rows[rows.length - 1].id;
            if (rows.length < batchSize) break;
        }

        this.logger.log(`rebuildAll done — rebuilt=${rebuilt} failed=${failed}`);
        return { rebuilt, failed };
    }

    /** Incremental: rating.aggregated event. */
    async applyRatingUpdate(productId: string, avgRating: Prisma.Decimal | null, reviewCount: number): Promise<void> {
        await this.prisma.productView
            .update({
                where: { id: productId },
                data: { avgRating, reviewCount, viewedAt: new Date() },
            })
            .catch((e) => {
                if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
                    return this.rebuild(productId);
                }
                throw e;
            });
    }

    /** Incremental: inventory.changed event. Re-sum stock cho product. */
    async applyStockUpdate(productId: string): Promise<void> {
        const result = await this.prisma.$queryRaw<Array<{ total_stock: number }>>`
            SELECT COALESCE(SUM(GREATEST(i.total_stock - i.reserved_stock, 0))::int, 0) AS total_stock
            FROM catalog.product_skus ps
            JOIN catalog.inventories i ON i.sku_id = ps.id
            WHERE ps.product_id = ${productId}::uuid AND ps.status = 1
        `;
        const totalStock = result[0]?.total_stock ?? 0;

        await this.prisma.productView
            .update({
                where: { id: productId },
                data: { totalStock, viewedAt: new Date() },
            })
            .catch((e) => {
                if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
                    return this.rebuild(productId);
                }
                throw e;
            });
    }

    async markDeleted(productId: string, tx?: Prisma.TransactionClient): Promise<void> {
        const executor = tx ?? this.prisma;
        await executor.productView
            .update({
                where: { id: productId },
                data: { deleted: 1, viewedAt: new Date() },
            })
            .catch((e) => {
                if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') return;
                throw e;
            });
    }
}
