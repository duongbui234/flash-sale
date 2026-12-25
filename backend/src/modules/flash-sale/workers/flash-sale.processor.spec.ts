import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Job, Queue } from 'bullmq';
import { mockDeep, type DeepMockProxy } from 'jest-mock-extended';
import { RedisService } from '@core/cache/redis.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { FlashSaleCampaignStatus, Prisma } from 'src/generated/prisma/client';

import { FlashSaleCampaignRepository, type CampaignWithItems } from '../campaign/flash-sale-campaign.repository';
import { FLASH_SALE_JOB } from '../flash-sale.constants';
import { FlashSaleQueueService } from '../queue/flash-sale-queue.service';
import { FlashSaleReconcileService } from './flash-sale-reconcile.service';
import { FlashSaleProcessor } from './flash-sale.processor';

// Bộ xử lý đọc campaign ngoài tx rồi mới ghi. Admin huỷ xen vào giữa thì bước ghi phải trượt
// (UPDATE có điều kiện theo status cũ), không được đè lên CANCELLED.

const CAMPAIGN_ID = 'campaign-uuid-1';
const SKU_ID = 'sku-uuid-1';

function makeCampaign(status: FlashSaleCampaignStatus): CampaignWithItems {
    const now = Date.now();
    return {
        id: CAMPAIGN_ID,
        name: 'Test Campaign',
        slug: 'test-campaign',
        startTime: new Date(now + 5 * 60_000),
        endTime: new Date(now + 65 * 60_000),
        status,
        maxUserPerSku: 2,
        queueBatchSize: 50,
        queueIntervalMs: 5000,
        createdBy: 'admin-1',
        createdAt: new Date(now),
        updatedAt: new Date(now),
        items: [
            {
                id: 'item-uuid-1',
                campaignId: CAMPAIGN_ID,
                skuId: SKU_ID,
                flashSalePrice: new Prisma.Decimal('100000'),
                allocatedStock: 10,
                soldCount: 0,
                createdAt: new Date(now),
                updatedAt: new Date(now),
            },
        ],
    };
}

describe('FlashSaleProcessor', () => {
    let processor: FlashSaleProcessor;
    let prisma: DeepMockProxy<PrismaService>;
    let tx: DeepMockProxy<Prisma.TransactionClient>;
    let repo: DeepMockProxy<FlashSaleCampaignRepository>;
    let reconcile: DeepMockProxy<FlashSaleReconcileService>;
    let outbox: DeepMockProxy<OutboxWriterService>;
    let queue: DeepMockProxy<Queue>;
    let pipeline: { set: jest.Mock; expire: jest.Mock; exec: jest.Mock<() => Promise<unknown>> };
    let redis: {
        pipeline: () => typeof pipeline;
        get: jest.Mock<() => Promise<string | null>>;
        ttl: jest.Mock<() => Promise<number>>;
        set: jest.Mock;
    };

    const run = (name: string) => processor.process({ name, data: { campaignId: CAMPAIGN_ID } } as Job);

    beforeEach(() => {
        prisma = mockDeep<PrismaService>();
        tx = mockDeep<Prisma.TransactionClient>();
        prisma.$transaction.mockImplementation(async (fn: (t: Prisma.TransactionClient) => Promise<unknown>) => fn(tx));
        repo = mockDeep<FlashSaleCampaignRepository>();
        reconcile = mockDeep<FlashSaleReconcileService>();
        outbox = mockDeep<OutboxWriterService>();
        queue = mockDeep<Queue>();
        pipeline = { set: jest.fn(), expire: jest.fn(), exec: jest.fn(() => Promise.resolve([])) };
        redis = {
            pipeline: () => pipeline,
            get: jest.fn(() => Promise.resolve<string | null>(JSON.stringify({ status: 'PRE_WARMING' }))),
            ttl: jest.fn(() => Promise.resolve(3600)),
            set: jest.fn(),
        };
        const redisService = mockDeep<RedisService>();
        redisService.getClient.mockReturnValue(redis as never);
        processor = new FlashSaleProcessor(
            prisma,
            redisService,
            repo,
            mockDeep<FlashSaleQueueService>(),
            reconcile,
            outbox,
            queue,
        );
    });

    describe('nạp sẵn', () => {
        beforeEach(() => {
            repo.findById.mockResolvedValue(makeCampaign(FlashSaleCampaignStatus.SCHEDULED));
        });

        it('SCHEDULED → PRE_WARMING có điều kiện, rồi nạp tồn kho và meta vào Redis', async () => {
            tx.flashSaleCampaign.updateMany.mockResolvedValue({ count: 1 });

            await expect(run(FLASH_SALE_JOB.PRE_WARM)).resolves.toEqual({ ok: true });

            expect(tx.flashSaleCampaign.updateMany).toHaveBeenCalledWith({
                where: { id: CAMPAIGN_ID, status: FlashSaleCampaignStatus.SCHEDULED },
                data: { status: FlashSaleCampaignStatus.PRE_WARMING },
            });
            expect(pipeline.set).toHaveBeenCalledWith(`flash:stock:${CAMPAIGN_ID}:${SKU_ID}`, 10);
            expect(pipeline.set).toHaveBeenCalledWith(
                `flash:campaign:${CAMPAIGN_ID}`,
                expect.stringContaining('"status":"PRE_WARMING"'),
            );
        });

        it('admin huỷ xen giữa: bỏ qua, không ghi key Redis nào', async () => {
            tx.flashSaleCampaign.updateMany.mockResolvedValue({ count: 0 });

            await expect(run(FLASH_SALE_JOB.PRE_WARM)).resolves.toEqual({ skipped: true });

            expect(pipeline.exec).not.toHaveBeenCalled();
        });

        it('một lệnh Redis lỗi: ném ra để tx rollback status và BullMQ thử lại', async () => {
            tx.flashSaleCampaign.updateMany.mockResolvedValue({ count: 1 });
            // ioredis: exec() không reject, lỗi từng lệnh nằm trong mảng kết quả.
            pipeline.exec.mockResolvedValue([
                [null, 'OK'],
                [new Error('OOM command not allowed'), undefined],
            ]);

            await expect(run(FLASH_SALE_JOB.PRE_WARM)).rejects.toThrow('OOM command not allowed');
        });
    });

    describe('mở bán', () => {
        beforeEach(() => {
            repo.findById.mockResolvedValue(makeCampaign(FlashSaleCampaignStatus.PRE_WARMING));
            tx.productSku.findMany.mockResolvedValue([{ productId: 'product-1' }] as never);
        });

        it('PRE_WARMING → ACTIVE có điều kiện, ghi outbox và hẹn nhịp phát vé', async () => {
            tx.flashSaleCampaign.updateMany.mockResolvedValue({ count: 1 });

            await expect(run(FLASH_SALE_JOB.ACTIVATE)).resolves.toEqual({ ok: true });

            expect(tx.flashSaleCampaign.updateMany).toHaveBeenCalledWith({
                where: { id: CAMPAIGN_ID, status: FlashSaleCampaignStatus.PRE_WARMING },
                data: { status: FlashSaleCampaignStatus.ACTIVE },
            });
            expect(outbox.writeEvent).toHaveBeenCalledTimes(1);
            expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(1);
        });

        it('status đổi xen giữa: bỏ qua, không outbox, không chạm Redis, không hẹn phát vé', async () => {
            tx.flashSaleCampaign.updateMany.mockResolvedValue({ count: 0 });

            await expect(run(FLASH_SALE_JOB.ACTIVATE)).resolves.toEqual({ skipped: true });

            expect(outbox.writeEvent).not.toHaveBeenCalled();
            expect(redis.set).not.toHaveBeenCalled();
            expect(queue.upsertJobScheduler).not.toHaveBeenCalled();
        });
    });

    describe('kết thúc', () => {
        it.each([FlashSaleCampaignStatus.ENDED, FlashSaleCampaignStatus.CANCELLED])(
            '%s: bỏ qua, không đối soát',
            async (status) => {
                repo.findById.mockResolvedValue(makeCampaign(status));

                await expect(run(FLASH_SALE_JOB.END)).resolves.toEqual({ skipped: true });

                expect(reconcile.reconcile).not.toHaveBeenCalled();
            },
        );

        it('ACTIVE: chạy đối soát', async () => {
            repo.findById.mockResolvedValue(makeCampaign(FlashSaleCampaignStatus.ACTIVE));

            await run(FLASH_SALE_JOB.END);

            expect(reconcile.reconcile).toHaveBeenCalledWith(CAMPAIGN_ID);
        });
    });
});
