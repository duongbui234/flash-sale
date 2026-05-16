/**
 * Phase 11 Smoke 03 — CDC Sync Event Lag
 *
 * POST /products tạo product mới với name unique. Poll /search?q=<name> mỗi
 * 500ms (timeout 10s). PASS nếu product xuất hiện trong search (chứng minh
 * CDC pipeline: Postgres -> outbox -> RabbitMQ -> consumer -> ES).
 *
 * Requires: SELLER_TOKEN env var. Auto-detect 1 categoryId từ DB nếu chưa
 * truyền qua CATEGORY_ID.
 *
 * Run: pnpm smoke:phase11:03
 */
import 'dotenv/config';
import axios from 'axios';
import { PrismaClient } from '../../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const API = process.env.API_BASE_URL ?? 'http://localhost:8000/api/v1';

async function main() {
    const token = process.env.SELLER_TOKEN;
    if (!token) {
        console.error('FAIL: SELLER_TOKEN env var missing');
        process.exit(1);
    }

    let categoryId = process.env.CATEGORY_ID;
    if (!categoryId) {
        const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
        const prisma = new PrismaClient({ adapter });
        const cat = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
            'SELECT id FROM catalog.category LIMIT 1',
        );
        await prisma.$disconnect();
        if (!cat.length) {
            console.error('FAIL: no category in catalog.category — seed first');
            process.exit(1);
        }
        categoryId = cat[0].id;
    }

    const unique = `SmokeTest ${Date.now()}`;
    console.log(`Creating product "${unique}" with category ${categoryId}`);

    const createRes = await axios.post(
        `${API}/products`,
        {
            name: unique,
            description: 'Smoke 03 sync-event test',
            categoryId,
            attributes: [{ name: 'Màu sắc', position: 0, values: ['Đỏ'] }],
            skus: [
                {
                    sku: `SMK-${Date.now()}`,
                    price: 100000,
                    originalPrice: 120000,
                    attributes: { 'Màu sắc': 'Đỏ' },
                    stock: 10,
                },
            ],
        },
        { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true },
    );
    if (createRes.status >= 400) {
        console.error('FAIL create product:', createRes.status, JSON.stringify(createRes.data));
        process.exit(1);
    }
    const productId: string = createRes.data?.data?.id ?? createRes.data?.id;
    console.log(`Created productId=${productId}`);

    const t0 = Date.now();
    for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const res = await axios.get(`${API}/search?q=${encodeURIComponent(unique)}`);
        const items: any[] = res.data?.data?.items ?? [];
        if (items.some((it) => it.productId === productId)) {
            const lag = Date.now() - t0;
            console.log(`PASS — lag=${lag}ms`);
            process.exit(0);
        }
    }
    console.error('FAIL: product not visible in search within 10s');
    process.exit(1);
}

main().catch((e) => {
    console.error('FAIL', e?.response?.data ?? e?.message ?? e);
    process.exit(1);
});
