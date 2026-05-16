import { createPrisma, BATCH_SIZE } from './shared.js';

/**
 * Phase 5.7 — Seed 3 Lorem Picsum images cho mỗi product hiện có.
 *
 *   - URL `https://picsum.photos/seed/<productId-prefix>/600/600`
 *     `seed=` lock kết quả → cùng prefix sẽ luôn trả cùng ảnh (deterministic
 *     idempotent). Lấy 8 ký tự đầu của uuid v7 (timestamp-ish) để cụm prefix
 *     phân bố đều, tránh đụng nhau giữa 2 product khác nhau.
 *   - 3 ảnh / product, position 0/1/2.
 *   - position=0 → isMain=true (đúng 1 ảnh chính / product, khớp partial
 *     unique index `ux_product_images_main`).
 *
 * Idempotent (re-run safe):
 *   Skip product nào đã có ≥1 ProductImage → không insert thêm để tránh
 *   vi phạm unique index khi seed lần 2.
 */

const prisma = createPrisma();
const IMAGES_PER_PRODUCT = 3;

async function seedProductImages(): Promise<void> {
    console.log('🖼  Seeding Product Images...');

    const totalProducts = await prisma.product.count({ where: { deleted: 0 } });
    if (totalProducts === 0) {
        console.warn('  ⚠️  Không có product nào — skip seed images.');
        return;
    }

    let cursor: string | undefined = undefined;
    let totalProcessed = 0;
    let totalInserted = 0;
    let totalSkipped = 0;

    while (totalProcessed < totalProducts) {
        const products: { id: string }[] = await prisma.product.findMany({
            where: { deleted: 0 },
            select: { id: true },
            take: BATCH_SIZE,
            ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
            orderBy: { id: 'asc' },
        });
        if (products.length === 0) break;

        // Pre-filter products đã có ảnh → tránh insert trùng (idempotent re-run).
        const productIds = products.map((p) => p.id);
        const existing = await prisma.productImage.findMany({
            where: { productId: { in: productIds } },
            select: { productId: true },
            distinct: ['productId'],
        });
        const existingSet = new Set(existing.map((e) => e.productId));

        const rows: Array<{
            productId: string;
            url: string;
            position: number;
            isMain: boolean;
            alt: string;
        }> = [];

        for (const p of products) {
            if (existingSet.has(p.id)) {
                totalSkipped += 1;
                continue;
            }
            const prefix = p.id.replace(/-/g, '').slice(0, 8);
            for (let i = 0; i < IMAGES_PER_PRODUCT; i++) {
                rows.push({
                    productId: p.id,
                    // `seed=` qua Picsum khoá kết quả → deterministic; thêm `i` để
                    // 3 ảnh khác nhau (cùng product mà 3 seed khác → 3 hình khác).
                    url: `https://picsum.photos/seed/${prefix}-${i}/600/600`,
                    position: i,
                    isMain: i === 0,
                    alt: `Product image ${i + 1}`,
                });
            }
        }

        if (rows.length > 0) {
            const res = await prisma.productImage.createMany({
                data: rows,
                skipDuplicates: true,
            });
            totalInserted += res.count;
        }

        totalProcessed += products.length;
        cursor = products[products.length - 1]!.id;
        console.log(
            `  ✅ Images: ${totalInserted.toLocaleString()} inserted | ` +
            `${totalSkipped.toLocaleString()} products skipped | ` +
            `${totalProcessed.toLocaleString()} / ${totalProducts.toLocaleString()}`,
        );
    }

    console.log(`  📊 Total Product Images: ${totalInserted.toLocaleString()} (skipped ${totalSkipped} products đã có ảnh)`);
}

seedProductImages()
    .catch((e) => {
        console.error('❌ Seed Product Images failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
