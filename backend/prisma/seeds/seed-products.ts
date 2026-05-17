import { faker } from '@faker-js/faker/locale/vi';
import { v7 as uuidv7 } from 'uuid';
import { createPrisma, config, batchCreate, pickRandom } from './shared.js';
import { generateProductSlug } from '../../src/modules/product/helpers/slug.helper.js';

const prisma = createPrisma();

interface ShopRef { id: string; name: string; }
interface CategoryRef { id: string; slug: string; }

async function seedProducts(): Promise<void> {
    console.log('📦 Seeding Products...');

    // Lấy mẫu shops từ DB (id + name) để gán shopId cho Product
    const shops: ShopRef[] = await prisma.shop.findMany({
        select: { id: true, name: true },
        take: 2000,
    });

    // Lấy các category LEAF (không có children) để gán cho product.
    // Raw query: LEFT JOIN self và filter WHERE children.id IS NULL.
    const leafCategories = await prisma.$queryRaw<CategoryRef[]>`
        SELECT c.id, c.slug
        FROM "catalog"."categories" c
        LEFT JOIN "catalog"."categories" ch ON ch.parent_id = c.id
        WHERE ch.id IS NULL AND c.is_active = true
    `;

    if (leafCategories.length === 0) {
        console.warn('  ⚠️  Không có leaf category nào — product sẽ có categoryId=null');
    }

    await batchCreate(
        'Products',
        config.products,
        (offset, size) =>
            Array.from({ length: size }, () => {
                const shop = pickRandom(shops);
                const category = leafCategories.length > 0 ? pickRandom(leafCategories) : null;
                const id = uuidv7();
                const name = faker.commerce.productName();

                return {
                    id,
                    shopId: shop.id,
                    categoryId: category?.id ?? null,
                    name,
                    slug: generateProductSlug(name, id),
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
