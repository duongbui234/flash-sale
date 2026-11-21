import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { ConsumeMessage } from 'amqplib';
import { mockDeep, type DeepMockProxy } from 'jest-mock-extended';
import { PrismaService } from 'src/core/database/prisma.service';
import { ProcessedEventService } from 'src/modules/messaging/consumers/processed-event.service';
import { OutboxWriterService } from 'src/modules/outbox/outbox-writer.service';
import { SEARCH_ROUTING_KEYS } from '../constants/search-events';
import { SearchBackfillService } from '../services/search-backfill.service';
import { SearchCategoryMovedConsumer } from './search-category-moved.consumer';

// Không khởi tạo transport AMQP khi gọi handler trực tiếp.
jest.mock('amqp-connection-manager', () => ({}));

describe('SearchCategoryMovedConsumer', () => {
    let prisma: DeepMockProxy<PrismaService>;
    let processed: DeepMockProxy<ProcessedEventService>;
    let backfill: DeepMockProxy<SearchBackfillService>;
    let outbox: DeepMockProxy<OutboxWriterService>;
    let consumer: SearchCategoryMovedConsumer;

    const msg = { properties: { headers: { 'x-event-id': 'evt-1' } } } as unknown as ConsumeMessage;

    beforeEach(() => {
        prisma = mockDeep<PrismaService>();
        processed = mockDeep<ProcessedEventService>();
        backfill = mockDeep<SearchBackfillService>();
        outbox = mockDeep<OutboxWriterService>();
        processed.markProcessed.mockResolvedValue(true);
        prisma.$transaction.mockImplementation(async (handler: (tx: PrismaService) => Promise<unknown>) =>
            handler(prisma),
        );
        consumer = new SearchCategoryMovedConsumer(prisma, processed, backfill, outbox);
    });

    it('lô đầu còn dữ liệu thì ghi event cho lô kế tiếp kèm cursor, trong cùng tx', async () => {
        backfill.reindexCategoryBatch.mockResolvedValue({ count: 200, indexed: 200, errors: 0, nextCursor: 'c-2' });

        const res = await consumer.onCategoryMoved({ categoryId: 'cat-b', cursor: null }, msg);

        expect(res).toBeUndefined();
        expect(backfill.reindexCategoryBatch).toHaveBeenCalledWith('cat-b', null);
        expect(outbox.writeEvent).toHaveBeenCalledWith(prisma, {
            aggregateType: 'SearchSync',
            aggregateId: 'cat-b',
            eventType: SEARCH_ROUTING_KEYS.CATEGORY_MOVED,
            payload: { categoryId: 'cat-b', cursor: 'c-2' },
        });
    });

    it('lô cuối (không còn cursor) thì dừng chuỗi', async () => {
        backfill.reindexCategoryBatch.mockResolvedValue({ count: 37, indexed: 37, errors: 0, nextCursor: null });

        await consumer.onCategoryMoved({ categoryId: 'cat-b', cursor: 'c-9' }, msg);

        expect(backfill.reindexCategoryBatch).toHaveBeenCalledWith('cat-b', 'c-9');
        expect(outbox.writeEvent).not.toHaveBeenCalled();
    });

    it('event đã xử lý (trùng x-event-id) thì không reindex lại', async () => {
        processed.markProcessed.mockResolvedValue(false);

        await consumer.onCategoryMoved({ categoryId: 'cat-b', cursor: null }, msg);

        expect(backfill.reindexCategoryBatch).not.toHaveBeenCalled();
        expect(outbox.writeEvent).not.toHaveBeenCalled();
    });

    it('lỗi khi index thì Nack để message vào DLX, không lên lịch lô tiếp', async () => {
        backfill.reindexCategoryBatch.mockRejectedValue(new Error('es down'));

        const res = await consumer.onCategoryMoved({ categoryId: 'cat-b', cursor: null }, msg);

        expect(res).toBeDefined();
        expect(outbox.writeEvent).not.toHaveBeenCalled();
    });
});
