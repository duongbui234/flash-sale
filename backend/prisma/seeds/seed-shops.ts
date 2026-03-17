import { faker } from '@faker-js/faker/locale/vi';
import { createPrisma, config, batchCreate, pickRandom, sampleIds } from './shared.js';

const prisma = createPrisma();

async function seedShops(): Promise<void> {
  console.log('🏪 Seeding Shops...');

  // Lấy 2000 mẫu userId từ DB thay vì giữ 100k ID trong RAM
  const userIds = await sampleIds(prisma, 'user');

  await batchCreate(
    'Shops',
    config.shops,
    (offset, size) =>
      Array.from({ length: size }, () => ({
        id: crypto.randomUUID(),
        ownerId: pickRandom(userIds),
        name: `${faker.company.name()} Store`,
        description: faker.company.catchPhrase(),
      })),
    (batch) => prisma.shop.createMany({ data: batch }),
  );

  console.log(`  📊 Total Shops: ${config.shops.toLocaleString()}\n`);
}

seedShops()
  .catch((e) => { console.error('❌ Seed Shops failed:', e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
