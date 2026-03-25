import { faker } from '@faker-js/faker/locale/vi';
import { createPrisma, config, batchCreate, pickRandom } from './shared.js';

const prisma = createPrisma();

interface ShopRef { id: string; name: string; }

async function seedProducts(): Promise<void> {
    console.log('📦 Seeding Products...');

    // Lấy mẫu shops từ DB (id + name) để gán shopId cho Product
    const shops: ShopRef[] = await prisma.shop.findMany({
        select: { id: true, name: true },
        take: 2000,
    });

    await batchCreate(
        'Products',
        config.products,
        (offset, size) =>
            Array.from({ length: size }, () => {
                const shop = pickRandom(shops);
                return {
                    id: crypto.randomUUID(),
                    shopId: shop.id,
                    name: faker.commerce.productName(),
                    description: faker.commerce.productDescription(),
                };
            }),
        (batch) => prisma.product.createMany({ data: batch }),
    );

    console.log(`  📊 Total Products: ${config.products.toLocaleString()}\n`);
}

seedProducts()
    .catch((e) => { console.error('❌ Seed Products failed:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); });
