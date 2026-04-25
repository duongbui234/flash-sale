import { CartStatus } from '../../src/generated/prisma/client.js';
import { v7 as uuidv7 } from 'uuid';
import { createPrisma, config, batchCreate, pickRandom, sampleIds } from './shared.js';

const prisma = createPrisma();

async function seedCarts(): Promise<void> {
    console.log('🛒 Seeding Carts...');

    const userIds = await sampleIds(prisma, 'user');

    // Business rule: 1 user chỉ có tối đa 1 cart ACTIVE.
    // Phase A: phát đúng 1 cart ACTIVE cho mỗi user (unique userId)
    const activeCount = Math.min(userIds.length, config.carts);
    await batchCreate(
        'Carts (ACTIVE)',
        activeCount,
        (offset, size) =>
            Array.from({ length: size }, (_, i) => ({
                id: uuidv7(),
                userId: userIds[offset + i]!,
                status: CartStatus.ACTIVE,
            })),
        (batch) => prisma.cart.createMany({ data: batch }),
    );

    // Phase B: các cart "lịch sử" với status không phải ACTIVE — được phép trùng user
    const historyStatuses: CartStatus[] = [
        CartStatus.ABANDONED, CartStatus.ABANDONED,
        CartStatus.CHECKOUT, CartStatus.CONVERTED,
    ];
    const remaining = config.carts - activeCount;
    if (remaining > 0) {
        await batchCreate(
            'Carts (history)',
            remaining,
            (_offset, size) =>
                Array.from({ length: size }, () => ({
                    id: uuidv7(),
                    userId: pickRandom(userIds),
                    status: pickRandom(historyStatuses),
                })),
            (batch) => prisma.cart.createMany({ data: batch }),
        );
    }

    console.log(`  📊 Total Carts: ${config.carts.toLocaleString()}\n`);
}

async function seedCartItems(): Promise<void> {
    console.log('🛍️ Seeding Cart Items...');

    const cartIds = await sampleIds(prisma, 'cart');

    // Lấy mẫu SKUs kèm product + shop info
    const skus = await prisma.productSku.findMany({
        select: {
            id: true,
            sku: true,
            price: true,
            attributes: true,
            product: {
                select: { shopId: true },
            },
        },
        take: 2000,
    });

    // Lấy shopName lookup
    const shopIds = [...new Set(skus.map((s) => s.product.shopId))];
    const shops = await prisma.shop.findMany({
        where: { id: { in: shopIds } },
        select: { id: true, name: true },
    });
    const shopMap = new Map(shops.map((s) => [s.id, s.name]));

    await batchCreate(
        'CartItems',
        config.cartItems,
        (_offset, size) =>
            Array.from({ length: size }, () => {
                const sku = pickRandom(skus);
                return {
                    cartId: pickRandom(cartIds),
                    shopId: sku.product.shopId,
                    shopName: shopMap.get(sku.product.shopId) ?? 'Unknown Shop',
                    skuId: sku.id,
                    skuInfo: sku.attributes as object,
                    price: sku.price,
                    quantity: Math.floor(Math.random() * 5) + 1,
                };
            }),
        (batch) => prisma.cartItem.createMany({ data: batch }),
    );

    console.log(`  📊 Total CartItems: ${config.cartItems.toLocaleString()}\n`);
}

async function main(): Promise<void> {
    await seedCarts();
    await seedCartItems();
}

main()
    .catch((e) => { console.error('❌ Seed Carts failed:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); });
