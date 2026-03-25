import { createPrisma } from './shared.js';

const prisma = createPrisma();

async function cleanup(): Promise<void> {
    console.log('🧹 Cleaning existing data...');
    // Xóa theo thứ tự NGƯỢC: bảng con trước, bảng cha sau
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.cartItem.deleteMany();
    await prisma.cart.deleteMany();
    await prisma.coupon.deleteMany();
    await prisma.campaign.deleteMany();
    await prisma.inventory.deleteMany();
    await prisma.productSku.deleteMany();
    await prisma.attributeValue.deleteMany();
    await prisma.productAttribute.deleteMany();
    await prisma.product.deleteMany();
    await prisma.shop.deleteMany();
    await prisma.user.deleteMany();
    console.log('  ✅ Cleanup done!\n');
}

cleanup()
    .catch((e) => { console.error('❌ Cleanup failed:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); });
