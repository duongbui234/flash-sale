import { faker } from '@faker-js/faker/locale/vi';
import { createPrisma, BATCH_SIZE, pickRandom } from './shared.js';

const prisma = createPrisma();

// ==================== Attribute Templates ====================
const ATTRIBUTE_TEMPLATES: Record<string, string[]> = {
    'Màu sắc': ['Đỏ', 'Xanh', 'Đen', 'Trắng', 'Vàng', 'Hồng'],
    'Size': ['S', 'M', 'L', 'XL', 'XXL'],
    'Dung lượng': ['64GB', '128GB', '256GB', '512GB'],
    'Chất liệu': ['Cotton', 'Polyester', 'Linen', 'Silk'],
};

const ATTR_NAMES = Object.keys(ATTRIBUTE_TEMPLATES);

// ==================== Seed Attributes + Values ====================
async function seedAttributesAndValues(): Promise<void> {
    console.log('🏷️  Seeding Attributes + Values...');

    let cursor: string | undefined = undefined;
    let totalInserted = 0;
    const totalProducts = await prisma.product.count();

    while (totalInserted < totalProducts) {
        const products: { id: string }[] = await prisma.product.findMany({
            select: { id: true },
            take: BATCH_SIZE,
            ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
            orderBy: { id: 'asc' },
        });

        if (products.length === 0) break;

        // Mỗi product tạo 2-3 attributes cùng values
        for (const product of products) {
            const numAttrs = Math.floor(Math.random() * 2) + 2; // 2-3 attributes
            const selectedAttrs = [...ATTR_NAMES]
                .sort(() => Math.random() - 0.5)
                .slice(0, numAttrs);

            for (let i = 0; i < selectedAttrs.length; i++) {
                const attrName = selectedAttrs[i]!;
                const allValues = ATTRIBUTE_TEMPLATES[attrName]!;
                // Chọn 2-4 values ngẫu nhiên
                const numValues = Math.floor(Math.random() * 3) + 2;
                const selectedValues = [...allValues]
                    .sort(() => Math.random() - 0.5)
                    .slice(0, numValues);

                await prisma.productAttribute.create({
                    data: {
                        productId: product.id,
                        name: attrName,
                        position: i,
                        values: {
                            create: selectedValues.map((val, idx) => ({
                                value: val,
                                position: idx,
                            })),
                        },
                    },
                });
            }
        }

        totalInserted += products.length;
        cursor = products[products.length - 1]!.id;
        console.log(`  ✅ Attributes: ${totalInserted.toLocaleString()} / ${totalProducts.toLocaleString()} products processed`);
    }
}

// ==================== Seed SKUs + Inventories ====================
async function seedSkusAndInventories(): Promise<void> {
    console.log('📊 Seeding SKUs + Inventories...');

    let cursor: string | undefined = undefined;
    let totalProducts = 0;
    let totalSkus = 0;
    const productCount = await prisma.product.count();

    while (totalProducts < productCount) {
        // Lấy products kèm attributes + values
        type ProductWithAttrs = {
            id: string;
            attributes: { name: string; values: { value: string }[] }[];
        };
        const products: ProductWithAttrs[] = await prisma.product.findMany({
            select: {
                id: true,
                attributes: {
                    select: {
                        name: true,
                        values: { select: { value: true } },
                    },
                    orderBy: { position: 'asc' },
                },
            },
            take: 500, // Nhỏ hơn vì nested create nặng
            ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
            orderBy: { id: 'asc' },
        });

        if (products.length === 0) break;

        for (const product of products) {
            // Tạo tổ hợp SKU từ attributes
            const attrArrays = product.attributes.map((a) => ({
                name: a.name,
                values: a.values.map((v) => v.value),
            }));

            // Tạo tổ hợp (cartesian product) — giới hạn 8 SKUs/product
            const combinations = cartesian(attrArrays).slice(0, 8);

            const skuData = combinations.map((combo, idx) => {
                const originalPrice = parseFloat(
                    faker.commerce.price({ min: 50_000, max: 5_000_000, dec: 0 }),
                );
                const discountPercent =
                    Math.random() > 0.5 ? Math.floor(Math.random() * 26) + 5 : 0;
                const price =
                    discountPercent > 0
                        ? Math.round(originalPrice * (1 - discountPercent / 100))
                        : originalPrice;

                const attrObj: Record<string, string> = {};
                combo.forEach((c) => { attrObj[c.name] = c.value; });

                const skuCode = `SKU-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;

                return {
                    sku: skuCode,
                    price,
                    originalPrice,
                    attributes: attrObj,
                    productId: product.id,
                };
            });

            // Tạo SKUs cho product này
            if (skuData.length > 0) {
                await prisma.productSku.createMany({ data: skuData });

                // Lấy lại SKU IDs vừa tạo để tạo Inventory
                const createdSkus = await prisma.productSku.findMany({
                    where: { productId: product.id },
                    select: { id: true },
                });

                const inventoryData = createdSkus.map((s) => {
                    const isFlash = Math.random() < 0.1;
                    const totalStock = Math.floor(Math.random() * 451) + 50;
                    return {
                        skuId: s.id,
                        totalStock,
                        isFlashSale: isFlash,
                        flashSaleStock: isFlash ? Math.floor(totalStock * 0.2) : 0,
                    };
                });

                await prisma.inventory.createMany({ data: inventoryData });
                totalSkus += skuData.length;
            }
        }

        totalProducts += products.length;
        cursor = products[products.length - 1]!.id;
        console.log(`  ✅ SKUs: ${totalSkus.toLocaleString()} (${totalProducts.toLocaleString()} / ${productCount.toLocaleString()} products)`);
    }

    console.log(`  📊 Total SKUs: ${totalSkus.toLocaleString()}`);
}

// ==================== Cartesian Product Helper ====================
interface AttrWithValues { name: string; values: string[]; }
interface ComboItem { name: string; value: string; }

function cartesian(attrs: AttrWithValues[]): ComboItem[][] {
    if (attrs.length === 0) return [[]];
    const [first, ...rest] = attrs;
    const restCombos = cartesian(rest);
    const result: ComboItem[][] = [];
    for (const val of first!.values) {
        for (const combo of restCombos) {
            result.push([{ name: first!.name, value: val }, ...combo]);
        }
    }
    return result;
}

// ==================== Main ====================
async function main(): Promise<void> {
    await seedAttributesAndValues();
    await seedSkusAndInventories();
}

main()
    .catch((e) => { console.error('❌ Seed SKUs failed:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); });
