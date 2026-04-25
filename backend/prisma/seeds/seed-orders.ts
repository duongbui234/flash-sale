import { OrderStatus } from '../../src/generated/prisma/client.js';
import { faker } from '@faker-js/faker/locale/vi';
import { v7 as uuidv7 } from 'uuid';
import { createPrisma, config, batchCreate, pickRandom, sampleIds } from './shared.js';

const prisma = createPrisma();

async function seedOrders(): Promise<void> {
    console.log('📝 Seeding Orders...');

    const userIds = await sampleIds(prisma, 'user');
    const shops = await prisma.shop.findMany({
        select: { id: true, name: true },
        take: 2000,
    });

    const statuses: OrderStatus[] = [
        OrderStatus.PENDING, OrderStatus.PAID, OrderStatus.PAID,
        OrderStatus.PROCESSING, OrderStatus.SHIPPED,
        OrderStatus.DELIVERED, OrderStatus.DELIVERED, OrderStatus.DELIVERED,
        OrderStatus.CANCELLED,
    ];

    await batchCreate(
        'Orders',
        config.orders,
        (offset, size) =>
            Array.from({ length: size }, (_, i) => {
                const shop = pickRandom(shops);
                const subTotal = Math.floor(Math.random() * 4_900_001) + 100_000;
                const shippingFee = Math.floor(Math.random() * 35_001) + 15_000;
                const discount = Math.random() > 0.7 ? Math.floor(Math.random() * 100_001) : 0;

                return {
                    id: uuidv7(),
                    orderNumber: `ORD-${Date.now().toString(36).toUpperCase()}-${(offset + i + 1).toString().padStart(7, '0')}`,
                    userId: pickRandom(userIds),
                    shopId: shop.id,
                    shopName: shop.name,
                    subTotal,
                    shippingFee,
                    discount,
                    totalPrice: subTotal + shippingFee - discount,
                    // SNAPSHOT địa chỉ giao hàng tại thời điểm tạo đơn (Phase 6.4)
                    shippingAddress: {
                        fullName: faker.person.fullName(),
                        phone: `0${faker.string.numeric(9)}`,
                        province: faker.location.state(),
                        district: faker.location.county(),
                        ward: faker.location.street(),
                        detail: faker.location.streetAddress(),
                    },
                    status: pickRandom(statuses),
                };
            }),
        (batch) => prisma.order.createMany({ data: batch }),
    );

    console.log(`  📊 Total Orders: ${config.orders.toLocaleString()}\n`);
}

async function seedOrderItems(): Promise<void> {
    console.log('📄 Seeding Order Items...');

    const orderIds = await sampleIds(prisma, 'order');

    // Lấy mẫu SKUs
    const skus = await prisma.productSku.findMany({
        select: { id: true, sku: true, price: true, attributes: true },
        take: 2000,
    });

    await batchCreate(
        'OrderItems',
        config.orderItems,
        (offset, size) =>
            Array.from({ length: size }, () => {
                const sku = pickRandom(skus);
                return {
                    id: uuidv7(),
                    orderId: pickRandom(orderIds),
                    skuId: sku.id,
                    skuInfo: {
                        sku: sku.sku,
                        attributes: sku.attributes,
                        priceAtOrder: sku.price,
                    },
                    price: sku.price,
                    quantity: Math.floor(Math.random() * 3) + 1,
                };
            }),
        (batch) => prisma.orderItem.createMany({ data: batch }),
    );

    console.log(`  📊 Total OrderItems: ${config.orderItems.toLocaleString()}\n`);
}

async function main(): Promise<void> {
    await seedOrders();
    await seedOrderItems();
}

main()
    .catch((e) => { console.error('❌ Seed Orders failed:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); });
