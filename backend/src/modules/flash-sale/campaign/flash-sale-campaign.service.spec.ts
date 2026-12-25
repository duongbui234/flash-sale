import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { FlashSaleCampaignStatus, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { AuditService } from '@core/audit/audit.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';

import { FlashSaleCampaignService } from './flash-sale-campaign.service';
import { FlashSaleCampaignRepository, CampaignWithItems } from './flash-sale-campaign.repository';
import {
    CampaignNotFoundException,
    FlashSalePriceInvalidException,
    FlashSaleScheduleTooSoonException,
    FlashSaleStockInsufficientException,
} from '../exceptions/flash-sale.exceptions';
import { CreateCampaignDto } from '../dto/create-campaign.dto';
import { AddItemsDto } from '../dto/add-items.dto';
import { FLASH_SALE_QUEUE } from '../flash-sale.constants';
import { FlashSaleInventorySyncService } from '../order/flash-sale-inventory-sync.service';
import { getQueueToken } from '@nestjs/bullmq';

// ── Helpers ───────────────────────────────────────────────────────────────────

const CAMPAIGN_ID = 'campaign-uuid-1';
const SKU_ID = 'sku-uuid-1';
const ADMIN_ID = 'admin-uuid-1';

function makeCampaign(overrides: Partial<CampaignWithItems> = {}): CampaignWithItems {
    const now = new Date();
    return {
        id: CAMPAIGN_ID,
        name: 'Flash Sale Test',
        slug: 'flash-sale-test',
        startTime: new Date(now.getTime() + 30 * 60 * 1000), // 30 min from now
        endTime: new Date(now.getTime() + 90 * 60 * 1000), // 90 min from now
        status: FlashSaleCampaignStatus.DRAFT,
        maxUserPerSku: 2,
        queueBatchSize: 50,
        queueIntervalMs: 5000,
        createdBy: ADMIN_ID,
        createdAt: now,
        updatedAt: now,
        items: [],
        ...overrides,
    };
}

function makeItem(overrides: Partial<{ id: string; skuId: string; allocatedStock: number; soldCount: number }> = {}) {
    return {
        id: 'item-uuid-1',
        campaignId: CAMPAIGN_ID,
        skuId: SKU_ID,
        flashSalePrice: new Prisma.Decimal('100000'),
        allocatedStock: 10,
        soldCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    };
}

function makeCreateDto(overrides: Partial<CreateCampaignDto> = {}): CreateCampaignDto {
    const now = new Date();
    return {
        name: 'Test Campaign',
        slug: 'test-campaign',
        startTime: new Date(now.getTime() + 30 * 60 * 1000),
        endTime: new Date(now.getTime() + 90 * 60 * 1000),
        maxUserPerSku: 2,
        queueBatchSize: 50,
        queueIntervalMs: 5000,
        ...overrides,
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('FlashSaleCampaignService', () => {
    let service: FlashSaleCampaignService;
    let prisma: DeepMockProxy<PrismaService>;
    let repo: DeepMockProxy<FlashSaleCampaignRepository>;
    let redisService: DeepMockProxy<RedisService>;
    let auditService: DeepMockProxy<AuditService>;
    let outbox: DeepMockProxy<OutboxWriterService>;
    let inventorySync: DeepMockProxy<FlashSaleInventorySyncService>;
    let tx: DeepMockProxy<Prisma.TransactionClient>;

    let flashSaleQueue: any;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        repo = mockDeep<FlashSaleCampaignRepository>();
        redisService = mockDeep<RedisService>();
        auditService = mockDeep<AuditService>();
        outbox = mockDeep<OutboxWriterService>();
        inventorySync = mockDeep<FlashSaleInventorySyncService>();
        // Mọi thao tác ghi chạy trong tx; ca nào cần tx riêng thì tự đặt lại.
        tx = mockDeep<Prisma.TransactionClient>();
        prisma.$transaction.mockImplementation(async (fn: (t: Prisma.TransactionClient) => Promise<unknown>) => fn(tx));
        flashSaleQueue = {
            add: jest.fn().mockResolvedValue({}),
            getJob: jest.fn().mockResolvedValue(null),
        };

        auditService.log.mockReturnValue(undefined);

        const ref = await Test.createTestingModule({
            providers: [
                FlashSaleCampaignService,
                { provide: PrismaService, useValue: prisma },
                { provide: FlashSaleCampaignRepository, useValue: repo },
                { provide: RedisService, useValue: redisService },
                { provide: AuditService, useValue: auditService },
                { provide: OutboxWriterService, useValue: outbox },
                { provide: FlashSaleInventorySyncService, useValue: inventorySync },
                { provide: getQueueToken(FLASH_SALE_QUEUE), useValue: flashSaleQueue },
            ],
        }).compile();

        service = ref.get(FlashSaleCampaignService);
    });

    // ── create ────────────────────────────────────────────────────────

    describe('create', () => {
        it('creates campaign with DRAFT status', async () => {
            const dto = makeCreateDto();
            const created = makeCampaign();
            prisma.flashSaleCampaign.create.mockResolvedValue(created);

            const result = await service.create(ADMIN_ID, dto);

            expect(result).toBe(created);
            expect(prisma.flashSaleCampaign.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: FlashSaleCampaignStatus.DRAFT }),
                }),
            );
        });

        it('throws BadRequestException when startTime >= endTime', async () => {
            const now = new Date();
            const dto = makeCreateDto({
                startTime: new Date(now.getTime() + 60_000),
                endTime: new Date(now.getTime() + 60_000), // same = invalid
            });

            await expect(service.create(ADMIN_ID, dto)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when startTime > endTime', async () => {
            const now = new Date();
            const dto = makeCreateDto({
                startTime: new Date(now.getTime() + 120_000),
                endTime: new Date(now.getTime() + 60_000), // before start
            });

            await expect(service.create(ADMIN_ID, dto)).rejects.toThrow(BadRequestException);
        });

        it('throws ConflictException on slug duplicate (P2002)', async () => {
            const dto = makeCreateDto();
            const prismaError = new Prisma.PrismaClientKnownRequestError('Unique constraint', {
                code: 'P2002',
                clientVersion: '5',
            });
            prisma.flashSaleCampaign.create.mockRejectedValue(prismaError);

            await expect(service.create(ADMIN_ID, dto)).rejects.toThrow(ConflictException);
        });

        it('rethrows unknown errors as-is', async () => {
            const dto = makeCreateDto();
            prisma.flashSaleCampaign.create.mockRejectedValue(new Error('Unknown DB error'));

            await expect(service.create(ADMIN_ID, dto)).rejects.toThrow('Unknown DB error');
        });

        it('logs audit on successful creation', async () => {
            const dto = makeCreateDto();
            prisma.flashSaleCampaign.create.mockResolvedValue(makeCampaign());

            await service.create(ADMIN_ID, dto);

            expect(auditService.log).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'flash_sale.campaign.created' }),
            );
        });

        it('applies default maxUserPerSku=1 when not provided', async () => {
            const dto = makeCreateDto({ maxUserPerSku: undefined });
            prisma.flashSaleCampaign.create.mockResolvedValue(makeCampaign());

            await service.create(ADMIN_ID, dto);

            expect(prisma.flashSaleCampaign.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ maxUserPerSku: 1 }),
                }),
            );
        });
    });

    // ── update ────────────────────────────────────────────────────────

    describe('update', () => {
        it('updates DRAFT campaign metadata', async () => {
            const campaign = makeCampaign();
            repo.findByIdInTx.mockResolvedValue(campaign);
            const updated = { ...campaign, name: 'Updated Name' };
            tx.flashSaleCampaign.update.mockResolvedValue(updated);

            const result = await service.update(CAMPAIGN_ID, { name: 'Updated Name' });

            expect(result.name).toBe('Updated Name');
        });

        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findByIdInTx.mockResolvedValue(null);

            await expect(service.update(CAMPAIGN_ID, {})).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws BadRequestException when campaign is not DRAFT', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.SCHEDULED }));

            await expect(service.update(CAMPAIGN_ID, {})).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when update results in startTime >= endTime', async () => {
            const now = new Date();
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            // Return campaign where startTime >= endTime after update
            const updated = makeCampaign({
                startTime: new Date(now.getTime() + 60_000),
                endTime: new Date(now.getTime() + 60_000),
            });
            tx.flashSaleCampaign.update.mockResolvedValue(updated);

            await expect(service.update(CAMPAIGN_ID, {})).rejects.toThrow(BadRequestException);
        });
    });

    // ── addItems ──────────────────────────────────────────────────────

    describe('addItems', () => {
        function setupAddItemsTx(
            overrides: Partial<{ price: Prisma.Decimal; inventory: { flashSaleStock: number } | null }> = {},
        ) {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findUnique.mockResolvedValue({
                    id: SKU_ID,
                    productId: 'product-1',
                    price: overrides.price ?? new Prisma.Decimal('150000'),
                } as never);
                // Như DB: UPDATE có điều kiện chỉ ăn dòng khi ngân sách còn đủ.
                const inventory = overrides.inventory === undefined ? { flashSaleStock: 100 } : overrides.inventory;
                tx.inventory.updateMany.mockImplementation(((args: Prisma.InventoryUpdateManyArgs) => {
                    const need = (args.where?.flashSaleStock as { gte: number }).gte;
                    return Promise.resolve({ count: inventory && inventory.flashSaleStock >= need ? 1 : 0 });
                }) as never);
                tx.inventory.findUnique.mockResolvedValue(inventory as never);
                outbox.writeEvent.mockResolvedValue(undefined);
                tx.flashSaleItem.create.mockResolvedValue(makeItem());
                return fn(tx);
            });
        }

        const validDto: AddItemsDto = {
            items: [{ skuId: SKU_ID, flashSalePrice: '100000', allocatedStock: 5 }],
        };

        it('creates flash sale items for a DRAFT campaign', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            setupAddItemsTx();

            const result = await service.addItems(CAMPAIGN_ID, validDto);

            expect(result).toHaveLength(1);
        });

        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findByIdInTx.mockResolvedValue(null);

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws BadRequestException when campaign is not DRAFT', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.ACTIVE }));

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when SKU not found in DB', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findUnique.mockResolvedValue(null);
                return fn(tx);
            });

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow(BadRequestException);
        });

        it('throws FlashSalePriceInvalidException when flashPrice >= sku price', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            setupAddItemsTx({ price: new Prisma.Decimal('80000') }); // flashPrice=100000 > sku=80000

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow(FlashSalePriceInvalidException);
        });

        it('throws FlashSalePriceInvalidException when flashPrice is zero', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            const dto: AddItemsDto = {
                items: [{ skuId: SKU_ID, flashSalePrice: '0', allocatedStock: 5 }],
            };
            setupAddItemsTx();

            await expect(service.addItems(CAMPAIGN_ID, dto)).rejects.toThrow(FlashSalePriceInvalidException);
        });

        it('throws FlashSaleStockInsufficientException when flashSaleStock < allocatedStock', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            setupAddItemsTx({ inventory: { flashSaleStock: 3 } }); // 3 < 5 requested

            const err = await service.addItems(CAMPAIGN_ID, validDto).catch((e: unknown) => e);

            expect(err).toBeInstanceOf(FlashSaleStockInsufficientException);
            expect((err as FlashSaleStockInsufficientException).getResponse()).toMatchObject({
                requested: 5,
                available: 3,
            });
        });

        it('throws FlashSaleStockInsufficientException when inventory is null', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            setupAddItemsTx({ inventory: null });

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow(FlashSaleStockInsufficientException);
        });

        it('throws ConflictException on duplicate SKU in campaign (P2002)', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findUnique.mockResolvedValue({
                    id: SKU_ID,
                    productId: 'product-1',
                    price: new Prisma.Decimal('150000'),
                } as never);
                tx.inventory.updateMany.mockResolvedValue({ count: 1 });
                outbox.writeEvent.mockResolvedValue(undefined);
                const p2002 = new Prisma.PrismaClientKnownRequestError('Unique', {
                    code: 'P2002',
                    clientVersion: '5',
                });
                tx.flashSaleItem.create.mockRejectedValue(p2002);
                return fn(tx);
            });

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow(ConflictException);
        });

        it('rethrows non-P2002 errors from flashSaleItem.create (line 302)', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findUnique.mockResolvedValue({
                    id: SKU_ID,
                    productId: 'product-1',
                    price: new Prisma.Decimal('150000'),
                } as never);
                tx.inventory.updateMany.mockResolvedValue({ count: 1 });
                outbox.writeEvent.mockResolvedValue(undefined);
                tx.flashSaleItem.create.mockRejectedValue(new Error('Unexpected DB error'));
                return fn(tx);
            });

            await expect(service.addItems(CAMPAIGN_ID, validDto)).rejects.toThrow('Unexpected DB error');
        });
    });

    // ── removeItem ────────────────────────────────────────────────────

    describe('removeItem', () => {
        it('removes item and reverses inventory pre-allocation', async () => {
            const item = makeItem();
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [item] as never }));
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findUniqueOrThrow.mockResolvedValue({ productId: 'product-1' } as never);
                tx.inventory.update.mockResolvedValue({} as never);
                outbox.writeEvent.mockResolvedValue(undefined);
                tx.flashSaleItem.delete.mockResolvedValue(item);
                return fn(tx);
            });

            await expect(service.removeItem(CAMPAIGN_ID, item.id)).resolves.toBeUndefined();
        });

        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findByIdInTx.mockResolvedValue(null);

            await expect(service.removeItem(CAMPAIGN_ID, 'item-1')).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws BadRequestException when campaign is not DRAFT', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.SCHEDULED }));

            await expect(service.removeItem(CAMPAIGN_ID, 'item-1')).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when item not found in campaign', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [] }));

            await expect(service.removeItem(CAMPAIGN_ID, 'non-existent-item')).rejects.toThrow(BadRequestException);
        });
    });

    // ── schedule ──────────────────────────────────────────────────────

    describe('schedule', () => {
        function makeCampaignWithItem() {
            return makeCampaign({ items: [makeItem()] as never });
        }

        it('transitions DRAFT → SCHEDULED and enqueues 3 BullMQ jobs', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaignWithItem());
            tx.flashSaleCampaign.update.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.SCHEDULED }));

            const result = await service.schedule(CAMPAIGN_ID);

            expect(result.status).toBe(FlashSaleCampaignStatus.SCHEDULED);
            expect(flashSaleQueue.add).toHaveBeenCalledTimes(3);
        });

        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findByIdInTx.mockResolvedValue(null);

            await expect(service.schedule(CAMPAIGN_ID)).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws BadRequestException (state machine) when SCHEDULED → SCHEDULED', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.SCHEDULED }));

            await expect(service.schedule(CAMPAIGN_ID)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when campaign has no items', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [] }));

            await expect(service.schedule(CAMPAIGN_ID)).rejects.toThrow(BadRequestException);
        });

        it('throws FlashSaleScheduleTooSoonException when startTime < 5 minutes away', async () => {
            const now = new Date();
            repo.findByIdInTx.mockResolvedValue(
                makeCampaign({
                    items: [makeItem()] as never,
                    startTime: new Date(now.getTime() + 60_000), // 1 min from now (< 5 min)
                    endTime: new Date(now.getTime() + 30 * 60 * 1000),
                }),
            );

            await expect(service.schedule(CAMPAIGN_ID)).rejects.toThrow(FlashSaleScheduleTooSoonException);
        });

        it('enqueues jobs with deterministic jobIds for deduplication', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaignWithItem());
            tx.flashSaleCampaign.update.mockResolvedValue(makeCampaign());

            await service.schedule(CAMPAIGN_ID);

            expect(flashSaleQueue.add).toHaveBeenCalledWith(
                expect.any(String),
                { campaignId: CAMPAIGN_ID },
                expect.objectContaining({ jobId: `prewarm-${CAMPAIGN_ID}` }),
            );
            expect(flashSaleQueue.add).toHaveBeenCalledWith(
                expect.any(String),
                { campaignId: CAMPAIGN_ID },
                expect.objectContaining({ jobId: `activate-${CAMPAIGN_ID}` }),
            );
            expect(flashSaleQueue.add).toHaveBeenCalledWith(
                expect.any(String),
                { campaignId: CAMPAIGN_ID },
                expect.objectContaining({ jobId: `end-${CAMPAIGN_ID}` }),
            );
        });

        it('logs audit when scheduled', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaignWithItem());
            tx.flashSaleCampaign.update.mockResolvedValue(makeCampaign());

            await service.schedule(CAMPAIGN_ID);

            expect(auditService.log).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'flash_sale.campaign.scheduled' }),
            );
        });
    });

    // ── cancel ────────────────────────────────────────────────────────

    describe('cancel', () => {
        it('cancels a DRAFT campaign', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [makeItem()] as never }));
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findMany.mockResolvedValue([{ id: SKU_ID, productId: 'product-1' }] as never);
                tx.inventory.update.mockResolvedValue({} as never);
                outbox.writeEvent.mockResolvedValue(undefined);
                tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                return fn(tx);
            });

            const result = await service.cancel(CAMPAIGN_ID);

            expect(result.status).toBe(FlashSaleCampaignStatus.CANCELLED);
        });

        it('cancels a SCHEDULED campaign', async () => {
            repo.findByIdInTx.mockResolvedValue(
                makeCampaign({ status: FlashSaleCampaignStatus.SCHEDULED, items: [makeItem()] as never }),
            );
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findMany.mockResolvedValue([{ id: SKU_ID, productId: 'product-1' }] as never);
                tx.inventory.update.mockResolvedValue({} as never);
                outbox.writeEvent.mockResolvedValue(undefined);
                tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                return fn(tx);
            });

            const result = await service.cancel(CAMPAIGN_ID);

            expect(result.status).toBe(FlashSaleCampaignStatus.CANCELLED);
        });

        it('throws CampaignNotFoundException when campaign not found', async () => {
            repo.findByIdInTx.mockResolvedValue(null);

            await expect(service.cancel(CAMPAIGN_ID)).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws BadRequestException (state machine) when ACTIVE → CANCELLED invalid', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.ACTIVE }));

            await expect(service.cancel(CAMPAIGN_ID)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when ENDED → CANCELLED invalid (terminal state)', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.ENDED }));

            await expect(service.cancel(CAMPAIGN_ID)).rejects.toThrow(BadRequestException);
        });

        it('logs audit on cancellation', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findMany.mockResolvedValue([] as never);
                tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                return fn(tx);
            });

            await service.cancel(CAMPAIGN_ID);

            expect(auditService.log).toHaveBeenCalledWith(
                expect.objectContaining({ action: 'flash_sale.campaign.cancelled' }),
            );
        });

        it('does not throw when removeScheduledJobs fails (best-effort, line 540)', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign());
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.productSku.findMany.mockResolvedValue([] as never);
                tx.flashSaleCampaign.update.mockResolvedValue({} as never);
                return fn(tx);
            });
            // Make getJob throw — triggers the catch.warn branch in removeScheduledJobs
            flashSaleQueue.getJob.mockRejectedValue(new Error('BullMQ unreachable'));

            // Should NOT throw — error is caught and logged as warn
            await expect(service.cancel(CAMPAIGN_ID)).resolves.toBeDefined();
        });
    });

    // ── Khoá campaign ─────────────────────────────────────────────────

    describe('khoá campaign trước khi đọc trạng thái', () => {
        const itemId = 'item-uuid-1';
        const actions: Array<[string, () => Promise<unknown>]> = [
            ['update', () => service.update(CAMPAIGN_ID, {})],
            ['addItems', () => service.addItems(CAMPAIGN_ID, { items: [] })],
            ['removeItem', () => service.removeItem(CAMPAIGN_ID, itemId)],
            ['schedule', () => service.schedule(CAMPAIGN_ID)],
            ['cancel', () => service.cancel(CAMPAIGN_ID)],
        ];

        it.each(actions)('%s: FOR UPDATE rồi đọc lại campaign, cùng một tx', async (_name, run) => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [makeItem()] as never }));
            tx.productSku.findUniqueOrThrow.mockResolvedValue({ productId: 'product-1' } as never);
            tx.productSku.findMany.mockResolvedValue([] as never);
            tx.flashSaleCampaign.update.mockResolvedValue(makeCampaign());

            await run();

            expect(inventorySync.lockCampaignStatus).toHaveBeenCalledWith(tx, CAMPAIGN_ID, 'update');
            expect(repo.findByIdInTx).toHaveBeenCalledWith(tx, CAMPAIGN_ID);
            expect(inventorySync.lockCampaignStatus.mock.invocationCallOrder[0]).toBeLessThan(
                repo.findByIdInTx.mock.invocationCallOrder.at(-1)!,
            );
        });

        it.each(actions)('%s: campaign đang bán thì từ chối ngay, không xếp hàng sau người mua', async (_name, run) => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.ACTIVE }));

            await expect(run()).rejects.toThrow(BadRequestException);

            expect(inventorySync.lockCampaignStatus).not.toHaveBeenCalled();
        });

        it('trạng thái đổi trong lúc chờ khoá: xét theo bản đọc sau khoá', async () => {
            repo.findByIdInTx
                .mockResolvedValueOnce(makeCampaign())
                .mockResolvedValueOnce(makeCampaign({ status: FlashSaleCampaignStatus.CANCELLED }));

            await expect(service.cancel(CAMPAIGN_ID)).rejects.toThrow(BadRequestException);

            expect(tx.flashSaleCampaign.update).not.toHaveBeenCalled();
        });

        it('schedule: gỡ job cũ trùng id trước khi xếp job mới (BullMQ bỏ qua id đã có)', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [makeItem()] as never }));
            const stale = { remove: jest.fn().mockResolvedValue(undefined) };
            flashSaleQueue.getJob.mockResolvedValue(stale);

            await service.schedule(CAMPAIGN_ID);

            expect(stale.remove).toHaveBeenCalledTimes(3);
            expect(stale.remove.mock.invocationCallOrder[2]).toBeLessThan(
                flashSaleQueue.add.mock.invocationCallOrder[0],
            );
        });

        it('schedule: xếp job lỗi thì status chưa đổi, admin thử lại được', async () => {
            repo.findByIdInTx.mockResolvedValue(makeCampaign({ items: [makeItem()] as never }));
            flashSaleQueue.add.mockRejectedValue(new Error('Redis unreachable'));

            await expect(service.schedule(CAMPAIGN_ID)).rejects.toThrow('Redis unreachable');

            expect(tx.flashSaleCampaign.update).not.toHaveBeenCalled();
            expect(auditService.log).not.toHaveBeenCalled();
        });
    });

    // ── listActive / list / getDetail ─────────────────────────────────

    describe('listActive', () => {
        it('calls repo.list with SCHEDULED, PRE_WARMING, ACTIVE statuses', async () => {
            repo.list.mockResolvedValue([]);

            await service.listActive();

            expect(repo.list).toHaveBeenCalledWith(
                expect.objectContaining({
                    statuses: expect.arrayContaining([
                        FlashSaleCampaignStatus.SCHEDULED,
                        FlashSaleCampaignStatus.PRE_WARMING,
                        FlashSaleCampaignStatus.ACTIVE,
                    ]),
                }),
            );
        });

        it('passes custom limit to repo', async () => {
            repo.list.mockResolvedValue([]);

            await service.listActive(5);

            expect(repo.list).toHaveBeenCalledWith(expect.objectContaining({ limit: 5 }));
        });
    });

    describe('list', () => {
        it('passes params through to repo.list', async () => {
            repo.list.mockResolvedValue([]);
            const params = { statuses: [FlashSaleCampaignStatus.DRAFT], limit: 10 };

            await service.list(params);

            expect(repo.list).toHaveBeenCalledWith(params);
        });
    });

    describe('getDetail', () => {
        // getDetail uses UUID regex — must pass a real UUID-v4-like string to trigger findById path
        const UUID_ID = '11111111-2222-1333-a444-555555555555';

        it('returns campaign with stockSource=db for non-ACTIVE status', async () => {
            repo.findById.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.DRAFT }));

            const result = await service.getDetail(UUID_ID);

            expect(result.stockSource).toBe('db');
        });

        it('throws CampaignNotFoundException when not found by UUID', async () => {
            repo.findById.mockResolvedValue(null);

            await expect(service.getDetail(UUID_ID)).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws CampaignNotFoundException when not found by slug', async () => {
            repo.findBySlug.mockResolvedValue(null);

            await expect(service.getDetail('flash-sale-test')).rejects.toThrow(CampaignNotFoundException);
        });

        it('uses findBySlug for non-UUID idOrSlug', async () => {
            repo.findBySlug.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.DRAFT }));

            await service.getDetail('flash-sale-test');

            expect(repo.findBySlug).toHaveBeenCalledWith('flash-sale-test');
            expect(repo.findById).not.toHaveBeenCalled();
        });

        it('uses findById for UUID idOrSlug', async () => {
            repo.findById.mockResolvedValue(makeCampaign({ status: FlashSaleCampaignStatus.DRAFT }));

            await service.getDetail(UUID_ID);

            expect(repo.findById).toHaveBeenCalledWith(UUID_ID);
            expect(repo.findBySlug).not.toHaveBeenCalled();
        });

        it('returns campaign with stockSource=redis and remainingStock for ACTIVE campaign', async () => {
            const item = makeItem();
            repo.findById.mockResolvedValue(
                makeCampaign({ status: FlashSaleCampaignStatus.ACTIVE, items: [item] as never }),
            );

            const pipeline = {
                get: jest.fn().mockReturnThis(),
                exec: jest.fn().mockResolvedValue([[null, '5']]),
            };
            const activeRedisMock = { pipeline: jest.fn().mockReturnValue(pipeline) };
            redisService.getClient.mockReturnValue(activeRedisMock as never);

            const result = await service.getDetail(UUID_ID);

            expect(result.stockSource).toBe('redis');
            expect((result as { items: { remainingStock: number }[] }).items[0].remainingStock).toBe(5);
        });
    });
});
