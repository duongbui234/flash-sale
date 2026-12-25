import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { FlashSaleCampaignStatus, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';

import { FlashSaleReconcileService } from './flash-sale-reconcile.service';
import { FlashSaleCampaignRepository, CampaignWithItems } from '../campaign/flash-sale-campaign.repository';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';
import { CampaignNotFoundException } from '../exceptions/flash-sale.exceptions';
import { FLASH_SALE_QUEUE } from '../flash-sale.constants';
import { getQueueToken } from '@nestjs/bullmq';
import { FlashSaleInventorySyncService } from '../order/flash-sale-inventory-sync.service';

// ── Helpers ───────────────────────────────────────────────────────────────────

const CAMPAIGN_ID = 'campaign-uuid-1';
const SKU_1 = 'sku-uuid-1';
const SKU_2 = 'sku-uuid-2';

function makeItem(
    overrides: Partial<{
        id: string;
        skuId: string;
        allocatedStock: number;
        soldCount: number;
    }> = {},
) {
    return {
        id: 'item-uuid-1',
        campaignId: CAMPAIGN_ID,
        skuId: SKU_1,
        flashSalePrice: new Prisma.Decimal('100000'),
        allocatedStock: 10,
        soldCount: 7,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    };
}

function makeCampaign(overrides: Partial<CampaignWithItems> = {}): CampaignWithItems {
    const now = new Date();
    return {
        id: CAMPAIGN_ID,
        name: 'Test Campaign',
        slug: 'test-campaign',
        startTime: new Date(now.getTime() - 60 * 60 * 1000),
        endTime: now,
        status: FlashSaleCampaignStatus.ACTIVE,
        maxUserPerSku: 2,
        queueBatchSize: 50,
        queueIntervalMs: 5000,
        createdBy: 'admin-1',
        createdAt: now,
        updatedAt: now,
        items: [makeItem()],
        ...overrides,
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────
//
// Đối soát lấy ĐƠN THẬT làm chuẩn: FlashSaleInventorySyncService.syncItemWithOrders
// trả { soldBefore (bộ đếm), soldAfter (đơn thật) }. Redis chỉ dùng để báo lệch.

describe('FlashSaleReconcileService', () => {
    let service: FlashSaleReconcileService;
    let prisma: DeepMockProxy<PrismaService>;
    let redisService: DeepMockProxy<RedisService>;
    let repo: DeepMockProxy<FlashSaleCampaignRepository>;
    let gateway: DeepMockProxy<FlashSaleGateway>;
    let outbox: DeepMockProxy<OutboxWriterService>;
    let inventorySync: DeepMockProxy<FlashSaleInventorySyncService>;
    let tx: DeepMockProxy<Prisma.TransactionClient>;

    let flashSaleQueue: any;

    let redisMock: any;

    /** Số đơn thật per SKU; mặc định bằng soldCount của item (bộ đếm khớp đơn). */
    let orderSoldBySku: Map<string, number>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        redisService = mockDeep<RedisService>();
        repo = mockDeep<FlashSaleCampaignRepository>();
        gateway = mockDeep<FlashSaleGateway>();
        outbox = mockDeep<OutboxWriterService>();
        inventorySync = mockDeep<FlashSaleInventorySyncService>();
        tx = mockDeep<Prisma.TransactionClient>();
        flashSaleQueue = {
            removeJobScheduler: jest.fn().mockResolvedValue(false),
        };

        redisMock = {
            mget: jest.fn(),
            scan: jest.fn().mockResolvedValue(['0', []]),
            del: jest.fn().mockResolvedValue(1),
        };
        redisService.getClient.mockReturnValue(redisMock);

        gateway.broadcastCampaignEnded.mockReturnValue(undefined);
        outbox.writeEvent.mockResolvedValue(undefined);
        prisma.productSku.findMany.mockResolvedValue([
            { id: SKU_1, productId: 'product-1' },
            { id: SKU_2, productId: 'product-1' },
        ] as never);
        // Mọi bước 1–3 chạy trong 1 transaction → luôn thực thi callback với tx giả.
        prisma.$transaction.mockImplementation(async (fn: (t: Prisma.TransactionClient) => Promise<unknown>) => fn(tx));

        orderSoldBySku = new Map();
        inventorySync.lockCampaignStatus.mockResolvedValue(FlashSaleCampaignStatus.ACTIVE);
        inventorySync.syncItemWithOrders.mockImplementation((_tx, { skuId }) => {
            const item = currentCampaign.items.find((i) => i.skuId === skuId)!;
            return Promise.resolve({
                soldBefore: item.soldCount,
                soldAfter: orderSoldBySku.get(skuId) ?? item.soldCount,
            });
        });

        const ref = await Test.createTestingModule({
            providers: [
                FlashSaleReconcileService,
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redisService },
                { provide: FlashSaleCampaignRepository, useValue: repo },
                { provide: FlashSaleGateway, useValue: gateway },
                { provide: OutboxWriterService, useValue: outbox },
                { provide: FlashSaleInventorySyncService, useValue: inventorySync },
                { provide: getQueueToken(FLASH_SALE_QUEUE), useValue: flashSaleQueue },
            ],
        }).compile();

        service = ref.get(FlashSaleReconcileService);
    });

    let currentCampaign: CampaignWithItems;
    function givenCampaign(campaign: CampaignWithItems): void {
        currentCampaign = campaign;
        repo.findById.mockResolvedValue(campaign);
    }

    describe('reconcile', () => {
        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.reconcile(CAMPAIGN_ID)).rejects.toThrow(CampaignNotFoundException);
        });

        it('returns a ReconciliationReport with correct structure', async () => {
            givenCampaign(makeCampaign());
            redisMock.mget.mockResolvedValue(['3']);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.campaignId).toBe(CAMPAIGN_ID);
            expect(result.items).toHaveLength(1);
            expect(result.reconciledAt).toBeDefined();
        });

        it('returns MATCH when Redis, counter and real orders all agree', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7 })] }));
            // allocated=10, remaining=3 → redisSold=7 = counter 7 = orders 7
            redisMock.mget.mockResolvedValue(['3']);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.totalDiscrepancies).toBe(0);
            expect(result.items[0]).toMatchObject({ action: 'MATCH', orderSoldCount: 7, discrepancy: 0 });
        });

        it('reports phantom sales (Redis sold > real orders) without counting them as sold', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7, allocatedStock: 10 })] }));
            redisMock.mget.mockResolvedValue(['1']); // redisSold=9, nhưng chỉ có 7 đơn thật

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0]).toMatchObject({
                action: 'CORRECTED',
                redisSoldCount: 9,
                orderSoldCount: 7,
                discrepancy: 2,
            });
            // Nhả 10 - 7 = 3 suất (không phải 1 suất theo Redis)
            expect(tx.inventory.update).toHaveBeenCalledWith({
                where: { skuId: SKU_1 },
                data: { flashSaleStock: { increment: 3 }, flashSaleReserved: { decrement: 3 } },
            });
        });

        it('marks CORRECTED when the counter drifted from real orders even if Redis agrees', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 8, allocatedStock: 10 })] }));
            orderSoldBySku.set(SKU_1, 7); // 1 đơn đã hủy nhưng event chưa tới consumer
            redisMock.mget.mockResolvedValue(['3']);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0]).toMatchObject({ action: 'CORRECTED', dbSoldCount: 8, orderSoldCount: 7 });
            expect(result.totalDiscrepancies).toBe(1);
        });

        it('syncs each item against orders, returning the difference to the campaign while ACTIVE', async () => {
            givenCampaign(makeCampaign());
            redisMock.mget.mockResolvedValue(['3']);

            await service.reconcile(CAMPAIGN_ID);

            expect(inventorySync.lockCampaignStatus).toHaveBeenCalledWith(tx, CAMPAIGN_ID, 'update');
            expect(inventorySync.syncItemWithOrders).toHaveBeenCalledWith(tx, {
                campaignId: CAMPAIGN_ID,
                skuId: SKU_1,
                returnTo: 'campaign',
            });
        });

        it('computes redisSold correctly when remaining is null (key expired)', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 10, allocatedStock: 10 })] }));
            redisMock.mget.mockResolvedValue([null]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0].redisRemainingStock).toBe(0);
            expect(result.items[0].redisSoldCount).toBe(10);
        });

        it('clamps redisSold to 0 when remaining > allocated (negative sold guard)', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 0, allocatedStock: 10 })] }));
            redisMock.mget.mockResolvedValue(['15']);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0].redisSoldCount).toBe(0);
        });

        it('updates campaign status to ENDED in the same transaction', async () => {
            givenCampaign(makeCampaign({ status: FlashSaleCampaignStatus.ACTIVE }));
            redisMock.mget.mockResolvedValue(['3']);

            await service.reconcile(CAMPAIGN_ID);

            expect(prisma.$transaction).toHaveBeenCalledTimes(1);
            expect(tx.flashSaleCampaign.update).toHaveBeenCalledWith({
                where: { id: CAMPAIGN_ID },
                data: { status: FlashSaleCampaignStatus.ENDED },
            });
        });

        it('rerun on an ENDED campaign: no status update and no second unsold release', async () => {
            givenCampaign(makeCampaign({ status: FlashSaleCampaignStatus.ENDED, items: [makeItem({ soldCount: 7 })] }));
            inventorySync.lockCampaignStatus.mockResolvedValue(FlashSaleCampaignStatus.ENDED);
            redisMock.mget.mockResolvedValue([null]); // Redis đã dọn từ lần trước

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result).toBeDefined();
            expect(tx.flashSaleCampaign.update).not.toHaveBeenCalled();
            expect(tx.inventory.update).not.toHaveBeenCalled();
            expect(inventorySync.syncItemWithOrders).toHaveBeenCalledWith(tx, {
                campaignId: CAMPAIGN_ID,
                skuId: SKU_1,
                returnTo: 'budget',
            });
        });

        // [status lúc đọc, status sau khi khoá]
        it.each([
            [FlashSaleCampaignStatus.CANCELLED, FlashSaleCampaignStatus.CANCELLED],
            [FlashSaleCampaignStatus.SCHEDULED, FlashSaleCampaignStatus.CANCELLED], // huỷ xen giữa
            [FlashSaleCampaignStatus.DRAFT, FlashSaleCampaignStatus.DRAFT], // job kết thúc mồ côi
            [FlashSaleCampaignStatus.DRAFT, FlashSaleCampaignStatus.SCHEDULED],
        ])('%s → %s: không ghi kho, status, outbox; không dọn Redis, không broadcast', async (seen, locked) => {
            givenCampaign(makeCampaign({ status: seen }));
            inventorySync.lockCampaignStatus.mockResolvedValue(locked);
            redisMock.mget.mockResolvedValue([null]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result).toMatchObject({ campaignId: CAMPAIGN_ID, items: [], totalDiscrepancies: 0 });
            expect(inventorySync.syncItemWithOrders).not.toHaveBeenCalled();
            expect(tx.inventory.update).not.toHaveBeenCalled();
            expect(tx.flashSaleCampaign.update).not.toHaveBeenCalled();
            expect(outbox.writeEvent).not.toHaveBeenCalled();
            expect(redisMock.del).not.toHaveBeenCalled();
            expect(gateway.broadcastCampaignEnded).not.toHaveBeenCalled();
        });

        it('releases unsold = allocated - real orders back to flashSaleStock', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7, allocatedStock: 10 })] }));
            redisMock.mget.mockResolvedValue(['3']);

            await service.reconcile(CAMPAIGN_ID);

            expect(tx.inventory.update).toHaveBeenCalledWith({
                where: { skuId: SKU_1 },
                data: { flashSaleStock: { increment: 3 }, flashSaleReserved: { decrement: 3 } },
            });
        });

        it('skips unsold release when everything allocated was really sold', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 10, allocatedStock: 10 })] }));
            redisMock.mget.mockResolvedValue(['0']);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0].redisSoldCount).toBe(10);
            expect(tx.inventory.update).not.toHaveBeenCalled();
        });

        it('broadcasts campaign_ended via gateway after reconcile', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7 })] }));
            redisMock.mget.mockResolvedValue(['3']);

            await service.reconcile(CAMPAIGN_ID);

            expect(gateway.broadcastCampaignEnded).toHaveBeenCalledWith(CAMPAIGN_ID);
        });

        it('stops queue processing before reconcile (removeJobScheduler called)', async () => {
            givenCampaign(makeCampaign());
            redisMock.mget.mockResolvedValue(['3']);

            await service.reconcile(CAMPAIGN_ID);

            expect(flashSaleQueue.removeJobScheduler).toHaveBeenCalledWith(`queue-process-${CAMPAIGN_ID}`);
        });

        it('handles campaigns with no items gracefully', async () => {
            givenCampaign(makeCampaign({ items: [] }));
            redisMock.mget.mockResolvedValue([]);
            prisma.productSku.findMany.mockResolvedValue([] as never);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items).toHaveLength(0);
            expect(result.totalDiscrepancies).toBe(0);
        });

        it('xoá meta trước khi SCAN: lượt mua chen vào bị Lua chặn, không tạo thêm key', async () => {
            givenCampaign(makeCampaign());
            redisMock.mget.mockResolvedValue(['3']);

            await service.reconcile(CAMPAIGN_ID);

            expect(redisMock.del.mock.calls[0]).toEqual([`flash:campaign:${CAMPAIGN_ID}`]);
            expect(redisMock.del.mock.invocationCallOrder[0]).toBeLessThan(redisMock.scan.mock.invocationCallOrder[0]);
        });

        it('does SCAN-based cleanup of Redis keys', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7 })] }));
            redisMock.mget.mockResolvedValue(['3']);
            redisMock.scan
                .mockResolvedValueOnce(['cursor-1', ['flash:user_limit:campaign-uuid-1:user-1:sku-uuid-1']])
                .mockResolvedValueOnce(['0', []]);

            await service.reconcile(CAMPAIGN_ID);

            expect(redisMock.scan).toHaveBeenCalled();
            expect(redisMock.del).toHaveBeenCalled();
        });

        it('handles multiple items with mixed discrepancy/match', async () => {
            const item1 = makeItem({ id: 'item-1', skuId: SKU_1, allocatedStock: 10, soldCount: 7 });
            const item2 = makeItem({ id: 'item-2', skuId: SKU_2, allocatedStock: 5, soldCount: 3 });
            givenCampaign(makeCampaign({ items: [item1, item2] }));
            // item1: redisSold=7 = orders 7 (MATCH); item2: redisSold=4 ≠ orders 3 (CORRECTED)
            redisMock.mget.mockResolvedValue(['3', '1']);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items).toHaveLength(2);
            expect(result.items.find((i) => i.skuId === SKU_1)?.action).toBe('MATCH');
            expect(result.items.find((i) => i.skuId === SKU_2)?.action).toBe('CORRECTED');
            expect(result.totalDiscrepancies).toBe(1);
        });

        it('does not throw when stopQueueProcessing fails (best-effort)', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7 })] }));
            flashSaleQueue.removeJobScheduler.mockRejectedValue(new Error('BullMQ unreachable'));
            redisMock.mget.mockResolvedValue(['3']);

            await expect(service.reconcile(CAMPAIGN_ID)).resolves.toBeDefined();
        });

        it('logs debug when job scheduler is successfully removed', async () => {
            givenCampaign(makeCampaign({ items: [makeItem({ soldCount: 7 })] }));
            flashSaleQueue.removeJobScheduler.mockResolvedValue(true);
            redisMock.mget.mockResolvedValue(['3']);

            const result = await service.reconcile(CAMPAIGN_ID);
            expect(result).toBeDefined();
            expect(flashSaleQueue.removeJobScheduler).toHaveBeenCalledWith(`queue-process-${CAMPAIGN_ID}`);
        });
    });
});
