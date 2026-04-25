import { faker } from '@faker-js/faker/locale/vi';
import { v7 as uuidv7 } from 'uuid';
import { createPrisma, config, batchCreate, sampleIds } from './shared.js';

const prisma = createPrisma();

async function seedShops(): Promise<void> {
    console.log('🏪 Seeding Shops...');

    // Invariant: 1 user = 1 shop (ép bởi @unique trên Shop.ownerId ở DB).
    // Phải lấy đúng số userId distinct = số shop cần tạo, không pickRandom (gây trùng).
    const userIds = await sampleIds(prisma, 'user', config.shops);
    if (userIds.length < config.shops) {
        throw new Error(
            `Không đủ user để tạo shop: cần ${config.shops}, DB chỉ có ${userIds.length}. Chạy seed-users trước.`,
        );
    }

    await batchCreate(
        'Shops',
        config.shops,
        (offset, size) =>
            Array.from({ length: size }, (_, i) => ({
                id: uuidv7(),
                ownerId: userIds[offset + i]!, // 1-1 mapping — không có owner trùng
                name: `${faker.company.name()} Store`,
                description: faker.company.catchPhrase(),
            })),
        (batch) => prisma.shop.createMany({ data: batch }),
    );

    console.log(`  📊 Total Shops: ${config.shops.toLocaleString()}\n`);
}

seedShops()
    .catch((e) => {
        console.error('❌ Seed Shops failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
