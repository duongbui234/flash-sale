/**
 * Chuyển danh mục sang cha khác thì product_view của mọi sản phẩm trong cây con
 * phải có category_path mới, vì listing (`categoryPath has`) và search
 * (`term categoryPath`) đều lọc theo cột này.
 *
 * Cây trước khi chuyển:   A > B > B1      C
 * Sau `move(B, C)`:       A               C > B > B1
 */
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'src/core/database/prisma.service';
import { CategoryService } from 'src/modules/category/category.service';
import { ProductViewService } from 'src/modules/product-view/product-view.service';
import { ProductViewRepository } from 'src/modules/product-view/product-view.repository';
import { OutboxWriterService } from 'src/modules/outbox/outbox-writer.service';
import { SEARCH_ROUTING_KEYS } from 'src/modules/search/constants/search-events';

// Shop cố định do prisma/seed-test.ts tạo (import file đó sẽ chạy lại seed).
const SHOP_ID = 'bbbbbbbb-0000-0000-0000-000000000001';

describe('Category move → product_view.category_path (integration)', () => {
    let prisma: PrismaService;
    let categories: CategoryService;
    let views: ProductViewService;
    let viewRepo: ProductViewRepository;

    const tag = `mv${Date.now().toString(36)}`;
    const ids: Record<'A' | 'B' | 'B1' | 'C', string> = { A: '', B: '', B1: '', C: '' };
    const productIds: string[] = [];

    async function createCategory(key: keyof typeof ids, parentId?: string) {
        const c = await categories.create({ name: `${tag} ${key}`, slug: `${tag}-${key.toLowerCase()}`, parentId });
        ids[key] = c.id;
    }

    async function createProduct(name: string, categoryId: string) {
        const p = await prisma.product.create({
            data: { shopId: SHOP_ID, categoryId, name: `${tag} ${name}`, slug: `${tag}-${name}`, status: 1 },
        });
        await prisma.productSku.create({
            data: {
                productId: p.id,
                sku: `${tag}-${name}`,
                price: 1000,
                originalPrice: 1000,
                attributes: {},
                status: 1,
            },
        });
        await views.rebuild(p.id);
        productIds.push(p.id);
        return p.id;
    }

    async function pathOf(productId: string) {
        const v = await prisma.productView.findUniqueOrThrow({ where: { id: productId } });
        return v.categoryPath;
    }

    async function listedIn(categoryId: string) {
        const { items } = await viewRepo.findAllCursor({ categoryId, limit: 100 });
        return items.map((i) => i.id).filter((id) => productIds.includes(id));
    }

    beforeAll(async () => {
        const config = { getOrThrow: (k: string) => process.env[k] } as unknown as ConfigService;
        prisma = new PrismaService(config);
        await prisma.$connect();
        categories = new CategoryService(prisma, new OutboxWriterService());
        views = new ProductViewService(prisma);
        viewRepo = new ProductViewRepository(prisma);

        await createCategory('A');
        await createCategory('B', ids.A);
        await createCategory('B1', ids.B);
        await createCategory('C');
    });

    afterAll(async () => {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: Object.values(ids).filter(Boolean) } } });
        await prisma.productView.deleteMany({ where: { id: { in: productIds } } });
        await prisma.productSku.deleteMany({ where: { productId: { in: productIds } } });
        await prisma.product.deleteMany({ where: { id: { in: productIds } } });
        const catIds = Object.values(ids).filter(Boolean);
        await prisma.categoryClosure.deleteMany({ where: { descendantId: { in: catIds } } });
        await prisma.category.deleteMany({ where: { id: { in: catIds } } });
        await prisma.$disconnect();
    });

    it('build lại category_path cho sản phẩm ở node được chuyển và ở cây con', async () => {
        const inB = await createProduct('in-b', ids.B);
        const inB1 = await createProduct('in-b1', ids.B1);
        const inA = await createProduct('in-a', ids.A);

        // Trước khi chuyển: path và listing đúng theo cây cũ.
        expect(await pathOf(inB)).toEqual([ids.A, ids.B]);
        expect(await pathOf(inB1)).toEqual([ids.A, ids.B, ids.B1]);
        expect((await listedIn(ids.A)).sort()).toEqual([inA, inB, inB1].sort());

        await categories.move(ids.B, { newParentId: ids.C });

        // Closure table đã đúng ngay sau move (phần này đang chạy tốt).
        const breadcrumb = (await categories.getBreadcrumb(ids.B1)).map((c) => c.id);
        expect(breadcrumb).toEqual([ids.C, ids.B, ids.B1]);

        // product_view phải theo cây mới.
        expect(await pathOf(inB)).toEqual([ids.C, ids.B]);
        expect(await pathOf(inB1)).toEqual([ids.C, ids.B, ids.B1]);
        expect((await listedIn(ids.C)).sort()).toEqual([inB, inB1].sort());
        // Sản phẩm ngoài cây con giữ nguyên.
        expect(await pathOf(inA)).toEqual([ids.A]);
        expect(await listedIn(ids.A)).toEqual([inA]);

        // Search được báo reindex cả cây bằng đúng một event, commit cùng tx với move.
        const events = await prisma.outboxEvent.findMany({ where: { aggregateId: ids.B } });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            aggregateType: 'SearchSync',
            eventType: SEARCH_ROUTING_KEYS.CATEGORY_MOVED,
            payload: { categoryId: ids.B, cursor: null },
        });
    });
});
