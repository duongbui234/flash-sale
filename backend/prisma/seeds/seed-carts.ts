import { CartStatus } from '../../src/generated/prisma/client.js';
import { createPrisma, config, batchCreate, pickRandom, sampleIds } from './shared.js';

const prisma = createPrisma();

async function seedCarts(): Promise<void> {
  console.log('🛒 Seeding Carts...');

  const userIds = await sampleIds(prisma, 'user');
  const statuses: CartStatus[] = [
    CartStatus.ACTIVE, CartStatus.ACTIVE, CartStatus.ACTIVE, CartStatus.ABANDONED,
  ];

  await batchCreate(
    'Carts',
    config.carts,
    (offset, size) =>
      Array.from({ length: size }, () => ({
        id: crypto.randomUUID(),
        userId: pickRandom(userIds),
        status: pickRandom(statuses),
      })),
    (batch) => prisma.cart.createMany({ data: batch }),
  );

  console.log(`  📊 Total Carts: ${config.carts.toLocaleString()}\n`);
}

async function seedCartItems(): Promise<void> {
  console.log('🛍️ Seeding Cart Items...');

  const cartIds = await sampleIds(prisma, 'cart');

  // Lấy mẫu products kèm shopId
  const products = await prisma.product.findMany({
    select: { id: true, name: true, price: true, shopId: true },
    take: 2000,
  });

  // Lấy shopName lookup
  const shopIds = [...new Set(products.map((p) => p.shopId))];
  const shops = await prisma.shop.findMany({
    where: { id: { in: shopIds } },
    select: { id: true, name: true },
  });
  const shopMap = new Map(shops.map((s) => [s.id, s.name]));

  await batchCreate(
    'CartItems',
    config.cartItems,
    (offset, size) =>
      Array.from({ length: size }, () => {
        const product = pickRandom(products);
        return {
          cartId: pickRandom(cartIds),
          shopId: product.shopId,
          shopName: shopMap.get(product.shopId) ?? 'Unknown Shop',
          productId: product.id,
          productName: product.name,
          price: product.price,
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
