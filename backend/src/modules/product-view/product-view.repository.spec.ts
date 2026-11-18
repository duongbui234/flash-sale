import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProductViewRepository } from './product-view.repository';

describe('ProductViewRepository.findAllCursor', () => {
    let prisma: DeepMockProxy<PrismaService>;
    let repo: ProductViewRepository;

    beforeEach(() => {
        prisma = mockDeep<PrismaService>();
        prisma.productView.findMany.mockResolvedValue([] as never);
        repo = new ProductViewRepository(prisma);
    });

    function lastWhere() {
        return prisma.productView.findMany.mock.calls[0][0]?.where;
    }

    it('lọc danh mục cha thì lấy cả sản phẩm của danh mục con qua categoryPath', async () => {
        await repo.findAllCursor({ categoryId: 'cat-dien-tu' });

        expect(lastWhere()).toMatchObject({
            OR: [{ categoryId: 'cat-dien-tu' }, { categoryPath: { has: 'cat-dien-tu' } }],
        });
        expect(lastWhere()).not.toHaveProperty('categoryId');
    });

    it('không có categoryId thì không thêm điều kiện danh mục', async () => {
        await repo.findAllCursor({});

        expect(lastWhere()).not.toHaveProperty('OR');
        expect(lastWhere()).not.toHaveProperty('categoryId');
    });

    it('lọc danh mục vẫn đi cùng các filter khác', async () => {
        await repo.findAllCursor({ categoryId: 'c1', shopId: 's1', isFlashSale: false, minPrice: 100 });

        expect(lastWhere()).toMatchObject({
            deleted: 0,
            status: 1,
            shopId: 's1',
            isFlashSale: false,
            OR: [{ categoryId: 'c1' }, { categoryPath: { has: 'c1' } }],
        });
    });
});
