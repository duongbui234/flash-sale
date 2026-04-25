import { DiscountType } from '../../src/generated/prisma/client.js';
import { faker } from '@faker-js/faker/locale/vi';
import { v7 as uuidv7 } from 'uuid';
import { createPrisma, config, batchCreate, pickRandom } from './shared.js';

const prisma = createPrisma();

async function seedCampaigns(): Promise<void> {
  console.log('🎯 Seeding Campaigns...');

  for (let i = 0; i < config.campaigns; i++) {
    const startDate = faker.date.between({ from: '2026-01-01', to: '2026-06-01' });
    const endDate = new Date(
      startDate.getTime() + (Math.floor(Math.random() * 7) + 1) * 86_400_000,
    );

    await prisma.campaign.create({
      data: {
        id: uuidv7(),
        name: `Flash Sale ${faker.date.month()} #${i + 1}`,
        description: faker.lorem.sentence(),
        startDate,
        endDate,
        isActive: Math.random() > 0.3,
      },
    });
  }
  console.log(`  ✅ Campaigns: ${config.campaigns}\n`);
}

async function seedCoupons(): Promise<void> {
  console.log('🎟️ Seeding Coupons...');

  const campaignIds = await prisma.campaign.findMany({ select: { id: true } });
  const ids = campaignIds.map((c) => c.id);

  await batchCreate(
    'Coupons',
    config.coupons,
    (offset, size) =>
      Array.from({ length: size }, (_, i) => {
        const type = Math.random() > 0.5 ? DiscountType.PERCENTAGE : DiscountType.FIXED_AMOUNT;
        return {
          campaignId: pickRandom(ids),
          code: `SALE${(offset + i + 1).toString().padStart(6, '0')}`,
          type,
          discountValue:
            type === DiscountType.PERCENTAGE
              ? Math.floor(Math.random() * 51) + 5
              : Math.floor(Math.random() * 200_001) + 10_000,
          minOrderValue: Math.floor(Math.random() * 500_001) + 100_000,
          maxDiscount:
            type === DiscountType.PERCENTAGE
              ? Math.floor(Math.random() * 300_001) + 50_000
              : null,
          usageLimit: Math.floor(Math.random() * 901) + 100,
          usageCount: 0,
        };
      }),
    (batch) => prisma.coupon.createMany({ data: batch }),
  );

  console.log(`  📊 Total Coupons: ${config.coupons.toLocaleString()}\n`);
}

async function main(): Promise<void> {
  await seedCampaigns();
  await seedCoupons();
}

main()
  .catch((e) => { console.error('❌ Seed Campaigns/Coupons failed:', e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
