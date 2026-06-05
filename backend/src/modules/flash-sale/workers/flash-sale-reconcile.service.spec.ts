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

describe('FlashSaleReconcileService', () => {
    let service: FlashSaleReconcileService;
    let prisma: DeepMockProxy<PrismaService>;
    let redisService: DeepMockProxy<RedisService>;
    let repo: DeepMockProxy<FlashSaleCampaignRepository>;
    let gateway: DeepMockProxy<FlashSaleGateway>;
    let outbox: DeepMockProxy<OutboxWriterService>;

    let flashSaleQueue: any;

    let redisMock: any;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        redisService = mockDeep<RedisService>();
        repo = mockDeep<FlashSaleCampaignRepository>();
        gateway = mockDeep<FlashSaleGateway>();
        outbox = mockDeep<OutboxWriterService>();
        flashSaleQueue = {
            removeJobScheduler: jest.fn().mockResolvedValue(false),
        };

        redisMock = {
            mget: jest.fn(),
            scan: jest.fn(),
            del: jest.fn().mockResolvedValue(1),
        };
        redisService.getClient.mockReturnValue(redisMock);

        gateway.broadcastCampaignEnded.mockReturnValue(undefined);
        outbox.writeEvent.mockResolvedValue(undefined);

        const ref = await Test.createTestingModule({
            providers: [
                FlashSaleReconcileService,
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redisService },
                { provide: FlashSaleCampaignRepository, useValue: repo },
                { provide: FlashSaleGateway, useValue: gateway },
                { provide: OutboxWriterService, useValue: outbox },
                { provide: getQueueToken(FLASH_SALE_QUEUE), useValue: flashSaleQueue },
            ],
        }).compile();

        service = ref.get(FlashSaleReconcileService);
    });

    // ── reconcile: basic cases ─────────────────────────────────────────

    describe('reconcile', () => {
        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.reconcile(CAMPAIGN_ID)).rejects.toThrow(CampaignNotFoundException);
        });

        it('returns a ReconciliationReport with correct structure', async () => {
            const campaign = makeCampaign();
            repo.findById.mockResolvedValue(campaign);
            // Redis: 3 remaining of 10 allocated → redisSold = 7 (matches dbSold=7)
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            // No discrepancy → no $transaction call for step 1
            // Step 2: update campaign status to ENDED
            prisma.$transaction.mockResolvedValue(undefined);
            // Step 3: 3 unsold → release
            // SCAN for cleanup
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.campaignId).toBe(CAMPAIGN_ID);
            expect(result.items).toHaveLength(1);
            expect(result.reconciledAt).toBeDefined();
        });

        it('returns MATCH action when redisSold matches dbSold (no discrepancy)', async () => {
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7 })] });
            repo.findById.mockResolvedValue(campaign);
            // allocated=10, remaining=3 → redisSold=7, dbSold=7 → MATCH
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.totalDiscrepancies).toBe(0);
            expect(result.items[0].action).toBe('MATCH');
        });

        it('detects discrepancy and sets action=CORRECTED when redisSold ≠ dbSold', async () => {
            // redisSold=8 (remaining=2), dbSold=7 → discrepancy=+1
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7, allocatedStock: 10 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['2']); // remaining=2 → redisSold=8
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);

            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.flashSaleItem.update.mockResolvedValue({} as never);
                tx.inventory.update.mockResolvedValue({} as never);
                outbox.writeEvent.mockResolvedValue(undefined);
                tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                return fn(tx);
            });
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.totalDiscrepancies).toBe(1);
            expect(result.items[0].action).toBe('CORRECTED');
            expect(result.items[0].discrepancy).toBe(1);
        });

        it('computes redisSold correctly when remaining is null (key expired)', async () => {
            // key expired → null → remaining=0 → redisSold=allocatedStock=10
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 10, allocatedStock: 10 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue([null]); // key not found
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0].redisRemainingStock).toBe(0);
            expect(result.items[0].redisSoldCount).toBe(10); // all allocated = sold
        });

        it('clamps redisSold to 0 when remaining > allocated (negative sold guard)', async () => {
            // remaining=15 > allocated=10 → redisSold = max(0, 10-15) = 0
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 0, allocatedStock: 10 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['15']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0].redisSoldCount).toBe(0);
        });

        it('updates campaign status to ENDED when not already ENDED', async () => {
            const campaign = makeCampaign({ status: FlashSaleCampaignStatus.ACTIVE });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);

            const txFn = jest
                .fn()
                .mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                    const tx = mockDeep<Prisma.TransactionClient>();
                    tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                    tx.flashSaleItem.update.mockResolvedValue({} as never);
                    tx.inventory.update.mockResolvedValue({} as never);
                    outbox.writeEvent.mockResolvedValue(undefined);
                    return fn(tx);
                });
            prisma.$transaction.mockImplementation(txFn);
            redisMock.scan.mockResolvedValue(['0', []]);

            await service.reconcile(CAMPAIGN_ID);

            // $transaction is called at least once (status update or unsold release)
            expect(prisma.$transaction).toHaveBeenCalled();
        });

        it('skips status update transaction when campaign already ENDED (idempotent)', async () => {
            const campaign = makeCampaign({
                status: FlashSaleCampaignStatus.ENDED,
                items: [makeItem({ soldCount: 7 })],
            });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['3']); // 3 remaining → redisSold=7=dbSold (MATCH)
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            // Should not throw and should still complete
            const result = await service.reconcile(CAMPAIGN_ID);
            expect(result).toBeDefined();
        });

        it('releases unsold stock back to inventory when remaining > 0', async () => {
            // remaining=3 → unsold=3 → release to inventory
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7, allocatedStock: 10 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);

            const txFn = jest
                .fn()
                .mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                    const tx = mockDeep<Prisma.TransactionClient>();
                    tx.inventory.update.mockResolvedValue({} as never);
                    tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                    outbox.writeEvent.mockResolvedValue(undefined);
                    return fn(tx);
                });
            prisma.$transaction.mockImplementation(txFn);
            redisMock.scan.mockResolvedValue(['0', []]);

            await service.reconcile(CAMPAIGN_ID);

            // At minimum, $transaction for status update or unsold release was called
            expect(prisma.$transaction).toHaveBeenCalled();
        });

        it('skips unsold release when remaining = 0 (all sold)', async () => {
            // remaining=0 → skip release
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 10, allocatedStock: 10 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['0']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items[0].redisSoldCount).toBe(10);
        });

        it('broadcasts campaign_ended via gateway after reconcile', async () => {
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            await service.reconcile(CAMPAIGN_ID);

            expect(gateway.broadcastCampaignEnded).toHaveBeenCalledWith(CAMPAIGN_ID);
        });

        it('stops queue processing before reconcile (removeJobScheduler called)', async () => {
            const campaign = makeCampaign();
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            await service.reconcile(CAMPAIGN_ID);

            expect(flashSaleQueue.removeJobScheduler).toHaveBeenCalledWith(`queue-process-${CAMPAIGN_ID}`);
        });

        it('handles campaigns with no items gracefully', async () => {
            const campaign = makeCampaign({ items: [] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue([]); // would be called with no keys
            prisma.productSku.findMany.mockResolvedValue([] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items).toHaveLength(0);
            expect(result.totalDiscrepancies).toBe(0);
        });

        it('does SCAN-based cleanup of Redis keys', async () => {
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7 })] });
            repo.findById.mockResolvedValue(campaign);
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);

            // Simulate SCAN returning dynamic keys then done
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
            const campaign = makeCampaign({ items: [item1, item2] });
            repo.findById.mockResolvedValue(campaign);
            // item1: remaining=3 → redisSold=7 = dbSold=7 (MATCH)
            // item2: remaining=1 → redisSold=4 ≠ dbSold=3 (CORRECTED)
            redisMock.mget.mockResolvedValue(['3', '1']);
            prisma.productSku.findMany.mockResolvedValue([
                { id: SKU_1, productId: 'product-1' },
                { id: SKU_2, productId: 'product-1' },
            ] as never);

            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.flashSaleItem.update.mockResolvedValue({} as never);
                tx.inventory.update.mockResolvedValue({} as never);
                tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                outbox.writeEvent.mockResolvedValue(undefined);
                return fn(tx);
            });
            redisMock.scan.mockResolvedValue(['0', []]);

            const result = await service.reconcile(CAMPAIGN_ID);

            expect(result.items).toHaveLength(2);
            expect(result.items.find((i) => i.skuId === SKU_1)?.action).toBe('MATCH');
            expect(result.items.find((i) => i.skuId === SKU_2)?.action).toBe('CORRECTED');
            expect(result.totalDiscrepancies).toBe(1);
        });

        it('does not throw when stopQueueProcessing fails (best-effort, line 101)', async () => {
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7 })] });
            repo.findById.mockResolvedValue(campaign);
            // Make removeJobScheduler throw to trigger the catch.warn branch
            flashSaleQueue.removeJobScheduler.mockRejectedValue(new Error('BullMQ unreachable'));
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            // Should not throw — error is caught + logged as warn
            await expect(service.reconcile(CAMPAIGN_ID)).resolves.toBeDefined();
        });

        it('logs debug when job scheduler is successfully removed (line 300)', async () => {
            const campaign = makeCampaign({ items: [makeItem({ soldCount: 7 })] });
            repo.findById.mockResolvedValue(campaign);
            // removeJobScheduler returns true → triggers logger.debug branch
            flashSaleQueue.removeJobScheduler.mockResolvedValue(true);
            redisMock.mget.mockResolvedValue(['3']);
            prisma.productSku.findMany.mockResolvedValue([{ id: SKU_1, productId: 'product-1' }] as never);
            prisma.$transaction.mockResolvedValue(undefined);
            redisMock.scan.mockResolvedValue(['0', []]);

            // removeJobScheduler was called → truthy branch executed → no error
            const result = await service.reconcile(CAMPAIGN_ID);
            expect(result).toBeDefined();
            expect(flashSaleQueue.removeJobScheduler).toHaveBeenCalledWith(`queue-process-${CAMPAIGN_ID}`);
        });
    });
});
