import { mockDeep, type DeepMockProxy } from 'jest-mock-extended';
import { ProductViewRepository } from '@modules/product-view/product-view.repository';
import { CATEGORY_REINDEX_BATCH_SIZE, SearchBackfillService } from './search-backfill.service';
import { SearchSyncService } from './search-sync.service';

describe('SearchBackfillService.reindexCategoryBatch', () => {
    let viewRepo: DeepMockProxy<ProductViewRepository>;
    let sync: DeepMockProxy<SearchSyncService>;
    let service: SearchBackfillService;

    beforeEach(() => {
        viewRepo = mockDeep<ProductViewRepository>();
        sync = mockDeep<SearchSyncService>();
        service = new SearchBackfillService(viewRepo, sync);
    });

    it('đọc một lô của cây con (gồm hàng ẩn), bulkUpsert rồi trả nextCursor', async () => {
        const items = [{ id: 'p1' }, { id: 'p2' }];
        viewRepo.findAllCursor.mockResolvedValue({ items, nextCursor: 'c-2' } as never);
        sync.bulkUpsert.mockResolvedValue({ indexed: 2, errors: 0 });

        const res = await service.reindexCategoryBatch('cat-b', null);

        expect(viewRepo.findAllCursor).toHaveBeenCalledWith({
            categoryId: 'cat-b',
            cursor: undefined,
            limit: CATEGORY_REINDEX_BATCH_SIZE,
            includeHidden: true,
        });
        expect(sync.bulkUpsert).toHaveBeenCalledWith(items);
        expect(res).toEqual({ count: 2, indexed: 2, errors: 0, nextCursor: 'c-2' });
    });

    it('truyền cursor của lô trước và kích thước lô tuỳ chọn', async () => {
        viewRepo.findAllCursor.mockResolvedValue({ items: [], nextCursor: null });
        sync.bulkUpsert.mockResolvedValue({ indexed: 0, errors: 0 });

        const res = await service.reindexCategoryBatch('cat-b', 'c-2', 50);

        expect(viewRepo.findAllCursor).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'c-2', limit: 50 }));
        expect(res).toEqual({ count: 0, indexed: 0, errors: 0, nextCursor: null });
    });

    it('lỗi từng doc trong bulk không làm hỏng lô, vẫn trả số lỗi', async () => {
        viewRepo.findAllCursor.mockResolvedValue({ items: [{ id: 'p1' }, { id: 'p2' }], nextCursor: null } as never);
        sync.bulkUpsert.mockResolvedValue({ indexed: 1, errors: 1 });

        const res = await service.reindexCategoryBatch('cat-b', null);

        expect(res).toMatchObject({ indexed: 1, errors: 1, nextCursor: null });
    });
});
