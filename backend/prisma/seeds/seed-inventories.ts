import { createPrisma, config, BATCH_SIZE } from './shared.js';

const prisma = createPrisma();

async function seedInventories(): Promise<void> {
  console.log('📋 Seeding Inventories...');

  // Inventory là 1-1 với Product → cần duyệt hết tất cả Product.
  // Dùng Cursor Pagination để query từng trang, tránh load 100k product ID vào RAM cùng lúc.
  let cursor: string | undefined = undefined;
  let totalInserted = 0;
  const totalProducts = await prisma.product.count();

  while (totalInserted < totalProducts) {
    // Query 1 trang product IDs
    const products: { id: string }[] = await prisma.product.findMany({
      select: { id: true },
      take: BATCH_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
    });

    if (products.length === 0) break;

    // Tạo Inventory cho mỗi Product trong trang này
    const inventoryData = products.map((p) => {
      const isFlash = Math.random() < 0.1;
      const totalStock = Math.floor(Math.random() * 451) + 50;
      return {
        productId: p.id,
        totalStock,
        reservedStock: 0,
        isFlashSale: isFlash,
        flashSaleStock: isFlash ? Math.floor(totalStock * 0.2) : 0,
        flashSaleReserved: 0,
        flashSaleSold: 0,
      };
    });

    await prisma.inventory.createMany({ data: inventoryData });

    totalInserted += products.length;
    cursor = products[products.length - 1]!.id;

    console.log(
      `  ✅ Inventories: ${totalInserted.toLocaleString()} / ${totalProducts.toLocaleString()}`,
    );
  }

  console.log(`  📊 Total Inventories: ${totalInserted.toLocaleString()}\n`);
}

seedInventories()
  .catch((e) => { console.error('❌ Seed Inventories failed:', e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
