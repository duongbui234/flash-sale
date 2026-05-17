import 'dotenv/config';
import { execSync } from 'child_process';
import { config } from './seeds/shared.js';

/**
 * ORCHESTRATOR — Bộ điều phối Seed Data
 *
 * Mỗi script con chạy dưới dạng CHILD PROCESS riêng biệt.
 * Khi script con kết thúc → Node.js giải phóng TOÀN BỘ RAM → Script tiếp theo khởi động với bộ nhớ sạch.
 * Nhờ vậy, dù seed hàng triệu records cũng không bao giờ tràn RAM.
 */

const NODE_CMD = 'node --import tsx';

const steps = [
    { label: '🧹 Cleanup',           script: 'prisma/seeds/cleanup.ts' },
    { label: '👤 Users',             script: 'prisma/seeds/seed-users.ts' },
    { label: '🏪 Shops',             script: 'prisma/seeds/seed-shops.ts' },
    { label: '🗂  Categories',        script: 'prisma/seeds/seed-categories.ts' },
    { label: '📦 Products',          script: 'prisma/seeds/seed-products.ts' },
    { label: '🏷️  SKUs + Inventories', script: 'prisma/seeds/seed-skus.ts' },
    { label: '🖼  Product Images',    script: 'prisma/seeds/seed-product-images.ts' },
    { label: '🎯 Campaigns + 🎟️ Coupons', script: 'prisma/seeds/seed-campaigns.ts' },
    { label: '🛒 Carts + 🛍️ CartItems',    script: 'prisma/seeds/seed-carts.ts' },
    { label: '📝 Orders + 📄 OrderItems',  script: 'prisma/seeds/seed-orders.ts' },
];

console.log('🚀 Starting seed process (Multi-process mode)...');
console.log(`📂 Steps: ${steps.length}\n`);

const startTime = Date.now();

for (const step of steps) {
    console.log(`\n${'═'.repeat(50)}`);
    console.log(`▶ ${step.label}`);
    console.log('═'.repeat(50));

    execSync(`${NODE_CMD} ${step.script}`, {
        stdio: 'inherit', // Kế thừa Terminal cha → output hiển thị realtime
        cwd: process.cwd(),
    });
}

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log('\n' + '═'.repeat(50));
console.log(`🎉 All seeds completed in ${elapsed}s!`);
console.log('═'.repeat(50));
console.log('📊 Summary:');
console.log(`  Users:       ${config.users.toLocaleString()}`);
console.log(`  Shops:       ${config.shops.toLocaleString()}`);
console.log(`  Products:    ${config.products.toLocaleString()}`);
console.log(`  SKUs + Inv:  (auto-generated per product)`);
console.log(`  Campaigns:   ${config.campaigns.toLocaleString()}`);
console.log(`  Coupons:     ${config.coupons.toLocaleString()}`);
console.log(`  Carts:       ${config.carts.toLocaleString()}`);
console.log(`  CartItems:   ${config.cartItems.toLocaleString()}`);
console.log(`  Orders:      ${config.orders.toLocaleString()}`);
console.log(`  OrderItems:  ${config.orderItems.toLocaleString()}`);
console.log('═'.repeat(50));
console.log('🔑 Admin login: admin@flashsale.com / Password123!');
console.log('🔑 User login:  user_000001@flashsale.com / Password123!');
