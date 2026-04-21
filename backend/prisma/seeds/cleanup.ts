import { createPrisma } from './shared.js';

const prisma = createPrisma();

async function cleanup(): Promise<void> {
    console.log('🧹 Cleaning existing data...');
    // Xóa theo thứ tự NGƯỢC FK: bảng con trước, bảng cha sau
    // Lưu ý các Restrict: User→Shop, Shop→Product, Shop→Order → phải xóa child trước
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
    await prisma.categoryClosure.deleteMany();
    await prisma.category.deleteMany();
    await prisma.shop.deleteMany();
    await prisma.sellerApplication.deleteMany();
    await prisma.rolePermission.deleteMany();
    await prisma.permission.deleteMany();
    await prisma.auditLog.deleteMany();
    await prisma.fileReference.deleteMany();
    await prisma.fileObject.deleteMany();
    await prisma.user.deleteMany();
    console.log('  ✅ Cleanup done!\n');
}

cleanup()
    .catch((e) => { console.error('❌ Cleanup failed:', e); process.exit(1); })
    .finally(async () => { await prisma.$disconnect(); });
