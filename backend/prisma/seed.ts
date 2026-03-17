import 'dotenv/config';
import { PrismaClient, Role, CartStatus, DiscountType, OrderStatus } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { faker } from '@faker-js/faker/locale/vi';
import bcrypt from 'bcrypt';

// Prisma 7: Driver Adapter — truyền connectionString trực tiếp
const adapter = new PrismaPg({ connectionString: process.env['DATABASE_URL']! });
const prisma = new PrismaClient({ adapter });

// ==================== CONFIG ====================
const BATCH_SIZE = 5_000;

const config = {
  users: 100_000,
  shops: 5_000,
  products: 100_000,
  campaigns: 50,
  coupons: 5_000,
  carts: 50_000,
  cartItems: 200_000,
  orders: 300_000,
  orderItems: 800_000,
};

// ==================== HELPERS ====================

/** Chọn ngẫu nhiên 1 phần tử từ mảng */
function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

/**
 * Batch insert với progress logging.
 * Chia nhỏ total thành từng batch BATCH_SIZE records,
 * tránh OOM (Out of Memory) khi insert hàng trăm nghìn records.
 */
async function batchCreate<T>(
  label: string,
  total: number,
  generate: (offset: number, size: number) => T[],
  insert: (batch: T[]) => Promise<unknown>,
): Promise<void> {
  for (let offset = 0; offset < total; offset += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, total - offset);
    const batch = generate(offset, size);
    await insert(batch);
    console.log(
      `  ✅ ${label}: ${(offset + size).toLocaleString()} / ${total.toLocaleString()}`,
    );
  }
}

// ==================== CLEANUP ====================
// Xóa theo thứ tự NGƯỢC: bảng con trước, bảng cha sau
async function cleanup(): Promise<void> {
  console.log('🧹 Cleaning existing data...');
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.cartItem.deleteMany();
  await prisma.cart.deleteMany();
  await prisma.coupon.deleteMany();
  await prisma.campaign.deleteMany();
  await prisma.inventory.deleteMany();
  await prisma.product.deleteMany();
  await prisma.shop.deleteMany();
  await prisma.user.deleteMany();
  console.log('  ✅ Cleanup done!\n');
}

// ==================== SEED USERS (100k) ====================

async function seedUsers(): Promise<string[]> {
  console.log('👤 Seeding Users...');
  // Hash password 1 LẦN duy nhất, dùng chung cho tất cả users
  // Vì đây là seed data, không cần mỗi user 1 password khác nhau
  const hashedPw = await bcrypt.hash('Password123!', 10);
  const ids: string[] = [];

  // 1 Admin account cố định
  const adminId = crypto.randomUUID();
  await prisma.user.create({
    data: {
      id: adminId,
      email: 'admin@flashsale.com',
      password: hashedPw,
      name: 'Super Admin',
      phone: '0901234567',
      role: Role.ADMIN,
    },
  });
  ids.push(adminId);
  console.log('  ✅ Admin: admin@flashsale.com / Password123!');

  // 99,999 regular users
  await batchCreate(
    'Users',
    config.users - 1,
    (offset, size) =>
      Array.from({ length: size }, (_, i) => {
        const id = crypto.randomUUID();
        ids.push(id);
        return {
          id,
          // Email dùng index để đảm bảo UNIQUE 100%
          email: `user_${(offset + i + 1).toString().padStart(6, '0')}@flashsale.com`,
          password: hashedPw,
          name: faker.person.fullName(),
          phone: `0${faker.string.numeric(9)}`, // 10 số bắt đầu bằng 0
          role: Role.USER,
        };
      }),
    (batch) => prisma.user.createMany({ data: batch }),
  );

  console.log(`  📊 Total Users: ${ids.length.toLocaleString()}\n`);
  return ids;
}

// ==================== SEED SHOPS (5k) ====================

interface ShopRef {
  id: string;
  name: string;
}

async function seedShops(userIds: string[]): Promise<ShopRef[]> {
  console.log('🏪 Seeding Shops...');
  const shops: ShopRef[] = [];

  await batchCreate(
    'Shops',
    config.shops,
    (offset, size) =>
      Array.from({ length: size }, () => {
        const id = crypto.randomUUID();
        const name = `${faker.company.name()} Store`;
        shops.push({ id, name });
        return {
          id,
          ownerId: pickRandom(userIds),
          name,
          description: faker.company.catchPhrase(),
        };
      }),
    (batch) => prisma.shop.createMany({ data: batch }),
  );

  console.log(`  📊 Total Shops: ${shops.length.toLocaleString()}\n`);
  return shops;
}

// ==================== SEED PRODUCTS (100k) ====================

interface ProductRef {
  id: string;
  name: string;
  price: number;
  shopId: string;
}

async function seedProducts(shops: ShopRef[]): Promise<ProductRef[]> {
  console.log('📦 Seeding Products...');
  const products: ProductRef[] = [];

  await batchCreate(
    'Products',
    config.products,
    (offset, size) =>
      Array.from({ length: size }, () => {
        const id = crypto.randomUUID();
        const shop = pickRandom(shops);
        const name = faker.commerce.productName();

        // Giá gốc: 50,000 - 5,000,000 VND
        const originalPrice = parseFloat(
          faker.commerce.price({ min: 50_000, max: 5_000_000, dec: 0 }),
        );
        // 50% sản phẩm có giảm giá 5-30%
        const discountPercent =
          Math.random() > 0.5 ? Math.floor(Math.random() * 26) + 5 : 0;
        const price =
          discountPercent > 0
            ? Math.round(originalPrice * (1 - discountPercent / 100))
            : originalPrice;

        products.push({ id, name, price, shopId: shop.id });

        return {
          id,
          shopId: shop.id,
          name,
          description: faker.commerce.productDescription(),
          originalPrice,
          price,
        };
      }),
    (batch) => prisma.product.createMany({ data: batch }),
  );

  console.log(`  📊 Total Products: ${products.length.toLocaleString()}\n`);
  return products;
}

// ==================== SEED INVENTORIES (100k, 1-1 với Products) ====================

async function seedInventories(products: ProductRef[]): Promise<void> {
  console.log('📋 Seeding Inventories...');

  await batchCreate(
    'Inventories',
    products.length,
    (offset, size) =>
      products.slice(offset, offset + size).map((p) => {
        // 10% sản phẩm tham gia Flash Sale
        const isFlash = Math.random() < 0.1;
        const totalStock = Math.floor(Math.random() * 451) + 50; // 50 - 500

        return {
          productId: p.id,
          totalStock,
          reservedStock: 0,
          isFlashSale: isFlash,
          flashSaleStock: isFlash ? Math.floor(totalStock * 0.2) : 0,
          flashSaleReserved: 0,
          flashSaleSold: 0,
        };
      }),
    (batch) => prisma.inventory.createMany({ data: batch }),
  );

  console.log(`  📊 Total Inventories: ${products.length.toLocaleString()}\n`);
}

// ==================== SEED CAMPAIGNS (50) ====================

async function seedCampaigns(): Promise<string[]> {
  console.log('🎯 Seeding Campaigns...');
  const ids: string[] = [];

  // Campaigns ít nên không cần batch
  for (let i = 0; i < config.campaigns; i++) {
    const id = crypto.randomUUID();
    ids.push(id);

    const startDate = faker.date.between({
      from: '2026-01-01',
      to: '2026-06-01',
    });
    // Kéo dài 1-7 ngày
    const endDate = new Date(
      startDate.getTime() + (Math.floor(Math.random() * 7) + 1) * 86_400_000,
    );

    await prisma.campaign.create({
      data: {
        id,
        name: `Flash Sale ${faker.date.month()} #${i + 1}`,
        description: faker.lorem.sentence(),
        startDate,
        endDate,
        isActive: Math.random() > 0.3, // 70% active
      },
    });
  }

  console.log(`  ✅ Campaigns: ${ids.length}\n`);
  return ids;
}

// ==================== SEED COUPONS (5k) ====================

async function seedCoupons(campaignIds: string[]): Promise<void> {
  console.log('🎟️ Seeding Coupons...');

  await batchCreate(
    'Coupons',
    config.coupons,
    (offset, size) =>
      Array.from({ length: size }, (_, i) => {
        const type =
          Math.random() > 0.5
            ? DiscountType.PERCENTAGE
            : DiscountType.FIXED_AMOUNT;

        return {
          campaignId: pickRandom(campaignIds),
          // Code unique: SALE000001, SALE000002, ...
          code: `SALE${(offset + i + 1).toString().padStart(6, '0')}`,
          type,
          discountValue:
            type === DiscountType.PERCENTAGE
              ? Math.floor(Math.random() * 51) + 5 // 5-55%
              : Math.floor(Math.random() * 200_001) + 10_000, // 10k-210k VND
          minOrderValue: Math.floor(Math.random() * 500_001) + 100_000, // 100k-600k
          maxDiscount:
            type === DiscountType.PERCENTAGE
              ? Math.floor(Math.random() * 300_001) + 50_000 // 50k-350k
              : null,
          usageLimit: Math.floor(Math.random() * 901) + 100, // 100-1000
          usageCount: 0,
        };
      }),
    (batch) => prisma.coupon.createMany({ data: batch }),
  );

  console.log(`  📊 Total Coupons: ${config.coupons.toLocaleString()}\n`);
}

// ==================== SEED CARTS (50k) ====================

async function seedCarts(userIds: string[]): Promise<string[]> {
  console.log('🛒 Seeding Carts...');
  const cartIds: string[] = [];

  // Phân bổ trạng thái thực tế: phần lớn ACTIVE
  const statuses: CartStatus[] = [
    CartStatus.ACTIVE,
    CartStatus.ACTIVE,
    CartStatus.ACTIVE,
    CartStatus.ABANDONED,
  ];

  await batchCreate(
    'Carts',
    config.carts,
    (offset, size) =>
      Array.from({ length: size }, () => {
        const id = crypto.randomUUID();
        cartIds.push(id);
        return {
          id,
          userId: pickRandom(userIds),
          status: pickRandom(statuses),
        };
      }),
    (batch) => prisma.cart.createMany({ data: batch }),
  );

  console.log(`  📊 Total Carts: ${cartIds.length.toLocaleString()}\n`);
  return cartIds;
}

// ==================== SEED CART ITEMS (200k) ====================

async function seedCartItems(
  cartIds: string[],
  products: ProductRef[],
  shops: ShopRef[],
): Promise<void> {
  console.log('🛍️ Seeding Cart Items...');

  // Build map shopId → shopName để lookup nhanh O(1)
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
          quantity: Math.floor(Math.random() * 5) + 1, // 1-5
        };
      }),
    (batch) => prisma.cartItem.createMany({ data: batch }),
  );

  console.log(
    `  📊 Total CartItems: ${config.cartItems.toLocaleString()}\n`,
  );
}

// ==================== SEED ORDERS (300k) ====================

async function seedOrders(
  userIds: string[],
  shops: ShopRef[],
): Promise<string[]> {
  console.log('📝 Seeding Orders...');
  const orderIds: string[] = [];

  // Phân bổ trạng thái thực tế: phần lớn DELIVERED
  const statuses: OrderStatus[] = [
    OrderStatus.PENDING,
    OrderStatus.PAID,
    OrderStatus.PAID,
    OrderStatus.PROCESSING,
    OrderStatus.SHIPPED,
    OrderStatus.DELIVERED,
    OrderStatus.DELIVERED,
    OrderStatus.DELIVERED,
    OrderStatus.CANCELLED,
  ];

  await batchCreate(
    'Orders',
    config.orders,
    (offset, size) =>
      Array.from({ length: size }, (_, i) => {
        const id = crypto.randomUUID();
        orderIds.push(id);

        const shop = pickRandom(shops);
        const subTotal = Math.floor(Math.random() * 4_900_001) + 100_000; // 100k - 5M
        const shippingFee = Math.floor(Math.random() * 35_001) + 15_000; // 15k - 50k
        const discount =
          Math.random() > 0.7
            ? Math.floor(Math.random() * 100_001)
            : 0;

        return {
          id,
          // Order number unique: ORD + timestamp base36 + index 7 chữ số
          orderNumber: `ORD-${Date.now().toString(36).toUpperCase()}-${(offset + i + 1).toString().padStart(7, '0')}`,
          userId: pickRandom(userIds),
          shopId: shop.id,
          shopName: shop.name,
          subTotal,
          shippingFee,
          discount,
          totalPrice: subTotal + shippingFee - discount,
          status: pickRandom(statuses),
        };
      }),
    (batch) => prisma.order.createMany({ data: batch }),
  );

  console.log(`  📊 Total Orders: ${orderIds.length.toLocaleString()}\n`);
  return orderIds;
}

// ==================== SEED ORDER ITEMS (800k) ====================

async function seedOrderItems(
  orderIds: string[],
  products: ProductRef[],
): Promise<void> {
  console.log('📄 Seeding Order Items...');

  await batchCreate(
    'OrderItems',
    config.orderItems,
    (offset, size) =>
      Array.from({ length: size }, () => {
        const product = pickRandom(products);
        return {
          orderId: pickRandom(orderIds),
          productId: product.id,
          productName: product.name,
          productImg: null,
          price: product.price,
          quantity: Math.floor(Math.random() * 3) + 1, // 1-3
        };
      }),
    (batch) => prisma.orderItem.createMany({ data: batch }),
  );

  console.log(
    `  📊 Total OrderItems: ${config.orderItems.toLocaleString()}\n`,
  );
}

// ==================== MAIN ====================

async function main(): Promise<void> {
  console.log('🚀 Starting seed process...');
  console.log(`📋 Plan: ~${Object.values(config).reduce((a, b) => a + b, 0).toLocaleString()} records`);
  console.log(`📦 Batch size: ${BATCH_SIZE.toLocaleString()}\n`);

  const startTime = Date.now();

  // Step 0: Cleanup
  await cleanup();

  // Step 1-2: Users → Shops (Parents first)
  const userIds = await seedUsers();
  const shops = await seedShops(userIds);

  // Step 3-4: Products → Inventories
  const products = await seedProducts(shops);
  await seedInventories(products);

  // Step 5-6: Campaigns → Coupons
  const campaignIds = await seedCampaigns();
  await seedCoupons(campaignIds);

  // Step 7-8: Carts → CartItems
  const cartIds = await seedCarts(userIds);
  await seedCartItems(cartIds, products, shops);

  // Step 9-10: Orders → OrderItems
  const orderIds = await seedOrders(userIds, shops);
  await seedOrderItems(orderIds, products);

  // Summary
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('═'.repeat(50));
  console.log(`🎉 Seed completed in ${elapsed}s!`);
  console.log('═'.repeat(50));
  console.log('📊 Summary:');
  console.log(`  Users:       ${config.users.toLocaleString()}`);
  console.log(`  Shops:       ${config.shops.toLocaleString()}`);
  console.log(`  Products:    ${config.products.toLocaleString()}`);
  console.log(`  Inventories: ${config.products.toLocaleString()}`);
  console.log(`  Campaigns:   ${config.campaigns.toLocaleString()}`);
  console.log(`  Coupons:     ${config.coupons.toLocaleString()}`);
  console.log(`  Carts:       ${config.carts.toLocaleString()}`);
  console.log(`  CartItems:   ${config.cartItems.toLocaleString()}`);
  console.log(`  Orders:      ${config.orders.toLocaleString()}`);
  console.log(`  OrderItems:  ${config.orderItems.toLocaleString()}`);
  console.log('═'.repeat(50));
  console.log('🔑 Admin login: admin@flashsale.com / Password123!');
  console.log('🔑 User login:  user_000001@flashsale.com / Password123!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
