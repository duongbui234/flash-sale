import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common';
import { FlashSaleCampaignStatus, OrderStatus, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { FeatureFlagsService } from 'src/core/feature-flags/feature-flags.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';

import { FlashSaleInventorySyncService } from './flash-sale-inventory-sync.service';
import { FlashSaleOrderService } from './flash-sale-order.service';
import { FlashSaleLuaLoader, FlashPurchaseResult } from '../helpers/flash-sale-lua-loader';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';
import {
    CampaignNotFoundException,
    CampaignNotActiveException,
    CampaignTimeBoundException,
    CheckoutTokenMissingException,
    FlashSaleOutOfStockException,
    FlashSaleUserLimitException,
} from '../exceptions/flash-sale.exceptions';
import { PlaceFlashSaleOrderDto } from '../dto/place-flash-sale-order.dto';

// ── Helpers ───────────────────────────────────────────────────────────────────

const CAMPAIGN_ID = 'campaign-uuid-1';
const USER_ID = 'user-uuid-1';
const SKU_ID = 'sku-uuid-1';

function makeMeta(
    overrides: Partial<{
        status: FlashSaleCampaignStatus;
        startTime: string;
        endTime: string;
        maxUserPerSku: number;
    }> = {},
) {
    const now = Date.now();
    return {
        id: CAMPAIGN_ID,
        name: 'Flash Sale Test',
        startTime: new Date(now - 60_000).toISOString(), // 1 min ago
        endTime: new Date(now + 60 * 60 * 1000).toISOString(), // 1 hour from now
        status: FlashSaleCampaignStatus.ACTIVE,
        maxUserPerSku: 2,
        queueBatchSize: 50,
        queueIntervalMs: 5000,
        items: [{ skuId: SKU_ID, flashSalePrice: '100000', allocatedStock: 10 }],
        ...overrides,
    };
}

function makeDto(overrides: Partial<PlaceFlashSaleOrderDto> = {}): PlaceFlashSaleOrderDto {
    return { skuId: SKU_ID, quantity: 1, ...overrides };
}

function makeOrder() {
    return {
        id: 'order-uuid-1',
        orderNumber: 'FS-20260605-AABBCC',
        userId: USER_ID,
        status: OrderStatus.PENDING,
        items: [],
    };
}

function makeFlashItem() {
    return {
        id: 'flash-item-1',
        campaignId: CAMPAIGN_ID,
        skuId: SKU_ID,
        flashSalePrice: new Prisma.Decimal('100000'),
        allocatedStock: 10,
        soldCount: 0,
        sku: {
            id: SKU_ID,
            price: new Prisma.Decimal('150000'),
            attributes: { color: 'red' },
            productId: 'product-1',
            product: { name: 'Test Product', shopId: 'shop-1' },
        },
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('FlashSaleOrderService', () => {
    let service: FlashSaleOrderService;
    let prisma: DeepMockProxy<PrismaService>;
    let redisService: DeepMockProxy<RedisService>;
    let luaLoader: DeepMockProxy<FlashSaleLuaLoader>;
    let outboxWriter: DeepMockProxy<OutboxWriterService>;
    let gateway: DeepMockProxy<FlashSaleGateway>;
    let featureFlags: DeepMockProxy<FeatureFlagsService>;
    let inventorySync: DeepMockProxy<FlashSaleInventorySyncService>;

    let redisMock: any;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        redisService = mockDeep<RedisService>();
        luaLoader = mockDeep<FlashSaleLuaLoader>();
        outboxWriter = mockDeep<OutboxWriterService>();
        gateway = mockDeep<FlashSaleGateway>();
        featureFlags = mockDeep<FeatureFlagsService>();
        inventorySync = mockDeep<FlashSaleInventorySyncService>();
        inventorySync.lockCampaignStatus.mockResolvedValue(FlashSaleCampaignStatus.ACTIVE);

        // Redis mock
        redisMock = {
            get: jest.fn(),
            del: jest.fn().mockResolvedValue(1),
            exists: jest.fn().mockResolvedValue(1), // meta còn → campaign chưa bị đối soát dọn
        };
        redisService.getClient.mockReturnValue(redisMock);

        const ref = await Test.createTestingModule({
            providers: [
                FlashSaleOrderService,
                { provide: PrismaService, useValue: prisma },
                { provide: RedisService, useValue: redisService },
                { provide: FlashSaleLuaLoader, useValue: luaLoader },
                { provide: OutboxWriterService, useValue: outboxWriter },
                { provide: FlashSaleGateway, useValue: gateway },
                { provide: FeatureFlagsService, useValue: featureFlags },
                { provide: FlashSaleInventorySyncService, useValue: inventorySync },
            ],
        }).compile();

        service = ref.get(FlashSaleOrderService);
    });

    // ── placeOrder: Kill Switch ────────────────────────────────────────

    describe('placeOrder — kill switch', () => {
        it('throws ServiceUnavailableException when kill switch disarmed (feature flag disabled)', async () => {
            featureFlags.isEnabled.mockResolvedValue(false);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                ServiceUnavailableException,
            );
        });

        it('does NOT throw ServiceUnavailableException when kill switch armed (feature flag enabled)', async () => {
            featureFlags.isEnabled.mockResolvedValue(true);
            // campaign not found → different error
            redisMock.get.mockResolvedValue(null);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignNotFoundException,
            );
            expect(featureFlags.isEnabled).toHaveBeenCalledWith('flash_sale_kill_switch', { userId: USER_ID });
        });
    });

    // ── placeOrder: Campaign meta validation ──────────────────────────

    describe('placeOrder — campaign meta validation', () => {
        beforeEach(() => {
            featureFlags.isEnabled.mockResolvedValue(true);
        });

        it('throws CampaignNotFoundException when meta not in Redis', async () => {
            redisMock.get.mockResolvedValue(null);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignNotFoundException,
            );
        });

        it('throws CampaignNotActiveException when status is DRAFT', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ status: FlashSaleCampaignStatus.DRAFT })));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignNotActiveException,
            );
        });

        it('throws CampaignNotActiveException when status is ENDED', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ status: FlashSaleCampaignStatus.ENDED })));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignNotActiveException,
            );
        });

        it('throws CampaignTimeBoundException BEFORE_START when now < startTime', async () => {
            const now = Date.now();
            redisMock.get.mockResolvedValue(
                JSON.stringify(
                    makeMeta({
                        startTime: new Date(now + 60 * 60 * 1000).toISOString(), // future
                        endTime: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
                    }),
                ),
            );

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignTimeBoundException,
            );
        });

        it('throws CampaignTimeBoundException AFTER_END when now >= endTime', async () => {
            const now = Date.now();
            redisMock.get.mockResolvedValue(
                JSON.stringify(
                    makeMeta({
                        startTime: new Date(now - 2 * 60 * 60 * 1000).toISOString(), // past
                        endTime: new Date(now - 60_000).toISOString(), // also past
                    }),
                ),
            );

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignTimeBoundException,
            );
        });
    });

    // ── placeOrder: Checkout token ─────────────────────────────────────

    describe('placeOrder — checkout token', () => {
        beforeEach(() => {
            featureFlags.isEnabled.mockResolvedValue(true);
            redisMock.get
                .mockResolvedValueOnce(JSON.stringify(makeMeta())) // campaign meta
                .mockResolvedValueOnce(null); // checkout token missing
        });

        it('throws CheckoutTokenMissingException when no checkout token', async () => {
            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CheckoutTokenMissingException,
            );
        });
    });

    // ── placeOrder: Lua atomic results ─────────────────────────────────

    describe('placeOrder — Lua results', () => {
        beforeEach(() => {
            featureFlags.isEnabled.mockResolvedValue(true);
            redisMock.get
                .mockResolvedValueOnce(JSON.stringify(makeMeta())) // meta
                .mockResolvedValueOnce('1'); // checkout token exists
        });

        it('throws FlashSaleOutOfStockException when Lua returns OUT_OF_STOCK', async () => {
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.OUT_OF_STOCK);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                FlashSaleOutOfStockException,
            );
        });

        it('throws FlashSaleUserLimitException when Lua returns USER_LIMIT_EXCEEDED', async () => {
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.USER_LIMIT_EXCEEDED);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                FlashSaleUserLimitException,
            );
        });

        it('throws CampaignNotActiveException when Lua returns CAMPAIGN_NOT_ACTIVE', async () => {
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.CAMPAIGN_NOT_ACTIVE);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignNotActiveException,
            );
        });
    });

    // ── placeOrder: Success path ───────────────────────────────────────

    describe('placeOrder — success path', () => {
        function setupSuccessPath() {
            featureFlags.isEnabled.mockResolvedValue(true);
            redisMock.get
                .mockResolvedValueOnce(JSON.stringify(makeMeta())) // meta
                .mockResolvedValueOnce('1'); // checkout token
            redisMock.del.mockResolvedValue(1);
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.SUCCESS);

            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.flashSaleItem.findUnique.mockResolvedValue(makeFlashItem() as never);
                tx.shop.findUnique.mockResolvedValue({ name: 'Test Shop' } as never);
                tx.order.create.mockResolvedValue(makeOrder() as never);
                tx.flashSaleItem.update.mockResolvedValue({} as never);
                tx.inventory.update.mockResolvedValue({} as never);
                outboxWriter.writeEvent.mockResolvedValue(undefined);
                return fn(tx);
            });

            gateway.notifyOrderResult.mockReturnValue(undefined);
        }

        it('returns the created order on success', async () => {
            setupSuccessPath();

            const result = await service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto());

            expect(result).toBeDefined();
            expect(result.id).toBe('order-uuid-1');
        });

        it('deletes checkout token after successful order', async () => {
            setupSuccessPath();

            await service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto());

            expect(redisMock.del).toHaveBeenCalled();
        });

        it('notifies order success via gateway', async () => {
            setupSuccessPath();

            await service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto());

            expect(gateway.notifyOrderResult).toHaveBeenCalledWith(
                USER_ID,
                expect.objectContaining({ status: 'success' }),
            );
        });

        it('throws FlashSaleOutOfStockException when FlashSaleItem not found in DB', async () => {
            featureFlags.isEnabled.mockResolvedValue(true);
            redisMock.get.mockResolvedValueOnce(JSON.stringify(makeMeta())).mockResolvedValueOnce('1');
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.SUCCESS);

            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.flashSaleItem.findUnique.mockResolvedValue(null);
                return fn(tx);
            });

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                InternalServerErrorException,
            );
        });
    });

    // ── placeOrder: DB fail + compensation ────────────────────────────

    describe('placeOrder — DB failure compensation', () => {
        function setupFailurePath() {
            featureFlags.isEnabled.mockResolvedValue(true);
            redisMock.get.mockResolvedValueOnce(JSON.stringify(makeMeta())).mockResolvedValueOnce('1');
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.SUCCESS);
            luaLoader.executeFlashCompensate.mockResolvedValue(1);
            gateway.notifyOrderResult.mockReturnValue(undefined);
        }

        it('throws InternalServerErrorException when DB tx fails', async () => {
            setupFailurePath();
            prisma.$transaction.mockRejectedValue(new Error('DB connection lost'));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                InternalServerErrorException,
            );
        });

        it('calls compensation Lua when DB tx fails', async () => {
            setupFailurePath();
            prisma.$transaction.mockRejectedValue(new Error('DB connection lost'));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow();

            expect(luaLoader.executeFlashCompensate).toHaveBeenCalled();
        });

        it('notifies order_result failed via gateway when DB tx fails', async () => {
            setupFailurePath();
            prisma.$transaction.mockRejectedValue(new Error('DB connection lost'));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow();

            expect(gateway.notifyOrderResult).toHaveBeenCalledWith(
                USER_ID,
                expect.objectContaining({ status: 'failed' }),
            );
        });

        it('still throws InternalServerErrorException even if compensation fails', async () => {
            setupFailurePath();
            prisma.$transaction.mockRejectedValue(new Error('DB error'));
            luaLoader.executeFlashCompensate.mockRejectedValue(new Error('Redis unreachable'));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                InternalServerErrorException,
            );
        });

        it('không cộng lại Redis khi meta đã mất (đối soát đã dọn): tránh stock key mồ côi', async () => {
            setupFailurePath();
            redisMock.exists.mockResolvedValue(0);
            prisma.$transaction.mockRejectedValue(new Error('DB error'));

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                InternalServerErrorException,
            );

            expect(redisMock.exists).toHaveBeenCalledWith(`flash:campaign:${CAMPAIGN_ID}`);
            expect(luaLoader.executeFlashCompensate).not.toHaveBeenCalled();
        });
    });

    // ── placeOrder: khoá campaign trong tx ────────────────────────────

    describe('placeOrder — khoá campaign trong tx', () => {
        let tx: DeepMockProxy<Prisma.TransactionClient>;

        beforeEach(() => {
            featureFlags.isEnabled.mockResolvedValue(true);
            redisMock.get.mockResolvedValueOnce(JSON.stringify(makeMeta())).mockResolvedValueOnce('1');
            luaLoader.executeFlashPurchase.mockResolvedValue(FlashPurchaseResult.SUCCESS);
            tx = mockDeep<Prisma.TransactionClient>();
            tx.flashSaleItem.findUnique.mockResolvedValue(makeFlashItem() as never);
            tx.shop.findUnique.mockResolvedValue({ name: 'Test Shop' } as never);
            tx.order.create.mockResolvedValue(makeOrder() as never);
            prisma.$transaction.mockImplementation(async (fn: (t: Prisma.TransactionClient) => Promise<unknown>) =>
                fn(tx),
            );
        });

        it('khoá FOR SHARE là việc đầu tiên của tx, trước khi đọc item', async () => {
            await service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto());

            expect(inventorySync.lockCampaignStatus).toHaveBeenCalledWith(tx, CAMPAIGN_ID, 'share');
            expect(inventorySync.lockCampaignStatus.mock.invocationCallOrder[0]).toBeLessThan(
                tx.flashSaleItem.findUnique.mock.invocationCallOrder[0],
            );
        });

        it('mỗi đơn là một nhóm thanh toán riêng (groupId UUID)', async () => {
            redisMock.get.mockResolvedValueOnce(JSON.stringify(makeMeta())).mockResolvedValueOnce('1');

            await service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto());
            await service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto());

            const groupIds = tx.order.create.mock.calls.map(([args]) => args.data.groupId);
            expect(groupIds).toEqual([
                expect.stringMatching(/^[0-9a-f-]{36}$/),
                expect.stringMatching(/^[0-9a-f-]{36}$/),
            ]);
            expect(groupIds[0]).not.toBe(groupIds[1]);
        });

        it('campaign vừa đóng: 400 CampaignNotActive, không tạo đơn, không cộng lại Redis, báo khách', async () => {
            inventorySync.lockCampaignStatus.mockResolvedValue(FlashSaleCampaignStatus.ENDED);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                CampaignNotActiveException,
            );

            expect(tx.order.create).not.toHaveBeenCalled();
            expect(tx.inventory.update).not.toHaveBeenCalled();
            expect(luaLoader.executeFlashCompensate).not.toHaveBeenCalled();
            expect(gateway.notifyOrderResult).toHaveBeenCalledWith(USER_ID, {
                campaignId: CAMPAIGN_ID,
                status: 'failed',
                message: 'Chiến dịch đã kết thúc',
            });
        });

        it('campaign không còn trong DB: 500 như mọi lỗi ghi đơn khác, không tạo đơn', async () => {
            inventorySync.lockCampaignStatus.mockResolvedValue(null);

            await expect(service.placeOrder(USER_ID, CAMPAIGN_ID, makeDto())).rejects.toThrow(
                InternalServerErrorException,
            );
            expect(tx.order.create).not.toHaveBeenCalled();
        });
    });
});
