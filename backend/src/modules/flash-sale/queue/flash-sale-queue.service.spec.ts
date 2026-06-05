import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { BadRequestException } from '@nestjs/common';
import { FlashSaleCampaignStatus } from 'src/generated/prisma/client';
import { RedisService } from '@core/cache/redis.service';

import { FlashSaleQueueService } from './flash-sale-queue.service';
import { FlashSaleGateway } from '../realtime/flash-sale.gateway';
import {
    CampaignNotFoundException,
    CampaignNotActiveException,
    CampaignTimeBoundException,
} from '../exceptions/flash-sale.exceptions';
import { CHECKOUT_TOKEN_TTL_SECONDS } from '../flash-sale.constants';

// ── Helpers ───────────────────────────────────────────────────────────────────

const CAMPAIGN_ID = 'campaign-uuid-1';
const USER_ID = 'user-uuid-1';
const SKU_ID = 'sku-uuid-1';

function makeMeta(
    overrides: Partial<{
        status: FlashSaleCampaignStatus;
        startTime: string;
        endTime: string;
        queueBatchSize: number;
        queueIntervalMs: number;
    }> = {},
) {
    const now = Date.now();
    return {
        id: CAMPAIGN_ID,
        name: 'Test Campaign',
        startTime: new Date(now - 60_000).toISOString(), // started 1 min ago
        endTime: new Date(now + 60 * 60 * 1000).toISOString(), // ends 1 hour from now
        status: FlashSaleCampaignStatus.ACTIVE,
        maxUserPerSku: 2,
        queueBatchSize: 50,
        queueIntervalMs: 5000,
        items: [{ skuId: SKU_ID, flashSalePrice: '100000', allocatedStock: 10 }],
        ...overrides,
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('FlashSaleQueueService', () => {
    let service: FlashSaleQueueService;
    let redisService: DeepMockProxy<RedisService>;
    let gateway: DeepMockProxy<FlashSaleGateway>;

    let redisMock: any;

    beforeEach(async () => {
        redisService = mockDeep<RedisService>();
        gateway = mockDeep<FlashSaleGateway>();

        redisMock = {
            get: jest.fn(),
            zadd: jest.fn().mockResolvedValue(1),
            zrank: jest.fn(),
            exists: jest.fn(),
            zpopmin: jest.fn(),
            pipeline: jest.fn(),
            zcard: jest.fn(),
        };
        redisService.getClient.mockReturnValue(redisMock);

        gateway.notifyCheckoutReady.mockReturnValue(undefined);
        gateway.broadcastQueueUpdate.mockReturnValue(undefined);
        gateway.broadcastStockUpdate.mockReturnValue(undefined);

        const ref = await Test.createTestingModule({
            providers: [
                FlashSaleQueueService,
                { provide: RedisService, useValue: redisService },
                { provide: FlashSaleGateway, useValue: gateway },
            ],
        }).compile();

        service = ref.get(FlashSaleQueueService);
    });

    // ── joinQueue ─────────────────────────────────────────────────────

    describe('joinQueue', () => {
        it('returns position and estimatedWaitSeconds on successful join', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zadd.mockResolvedValue(1);
            redisMock.zrank.mockResolvedValue(4); // 0-indexed → position 5

            const result = await service.joinQueue(CAMPAIGN_ID, USER_ID);

            expect(result.position).toBe(5);
            expect(result.estimatedWaitSeconds).toBeGreaterThan(0);
        });

        it('returns position=1 when user is first in queue', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zadd.mockResolvedValue(1);
            redisMock.zrank.mockResolvedValue(0); // rank 0 = position 1

            const result = await service.joinQueue(CAMPAIGN_ID, USER_ID);

            expect(result.position).toBe(1);
        });

        it('is idempotent — second join returns existing position (zadd NX returns 0)', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zadd.mockResolvedValue(0); // already in queue
            redisMock.zrank.mockResolvedValue(2); // position 3

            const result = await service.joinQueue(CAMPAIGN_ID, USER_ID);

            expect(result.position).toBe(3);
        });

        it('throws CampaignNotFoundException when meta missing from Redis', async () => {
            redisMock.get.mockResolvedValue(null);

            await expect(service.joinQueue(CAMPAIGN_ID, USER_ID)).rejects.toThrow(CampaignNotFoundException);
        });

        it('throws CampaignNotActiveException when campaign status is DRAFT', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ status: FlashSaleCampaignStatus.DRAFT })));

            await expect(service.joinQueue(CAMPAIGN_ID, USER_ID)).rejects.toThrow(CampaignNotActiveException);
        });

        it('throws CampaignNotActiveException when campaign status is ENDED', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ status: FlashSaleCampaignStatus.ENDED })));

            await expect(service.joinQueue(CAMPAIGN_ID, USER_ID)).rejects.toThrow(CampaignNotActiveException);
        });

        it('throws CampaignTimeBoundException BEFORE_START when startTime is in future', async () => {
            const now = Date.now();
            redisMock.get.mockResolvedValue(
                JSON.stringify(
                    makeMeta({
                        startTime: new Date(now + 60 * 60 * 1000).toISOString(), // future
                        endTime: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
                    }),
                ),
            );

            await expect(service.joinQueue(CAMPAIGN_ID, USER_ID)).rejects.toThrow(CampaignTimeBoundException);
        });

        it('throws CampaignTimeBoundException AFTER_END when endTime has passed', async () => {
            const now = Date.now();
            redisMock.get.mockResolvedValue(
                JSON.stringify(
                    makeMeta({
                        startTime: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
                        endTime: new Date(now - 60_000).toISOString(), // past
                    }),
                ),
            );

            await expect(service.joinQueue(CAMPAIGN_ID, USER_ID)).rejects.toThrow(CampaignTimeBoundException);
        });

        it('throws BadRequestException when user rank is null after ZADD (race ZADD/ZRANK)', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zadd.mockResolvedValue(1);
            redisMock.zrank.mockResolvedValue(null); // user was popped between ZADD and ZRANK

            await expect(service.joinQueue(CAMPAIGN_ID, USER_ID)).rejects.toThrow(BadRequestException);
        });

        it('computes estimatedWait correctly: position=120, batch=50, interval=5000 → 15s', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ queueBatchSize: 50, queueIntervalMs: 5000 })));
            redisMock.zadd.mockResolvedValue(1);
            redisMock.zrank.mockResolvedValue(119); // position 120

            const result = await service.joinQueue(CAMPAIGN_ID, USER_ID);

            // ceil(120/50) = 3, 3*5000/1000 = 15
            expect(result.estimatedWaitSeconds).toBe(15);
        });
    });

    // ── getPosition ───────────────────────────────────────────────────

    describe('getPosition', () => {
        it('returns IN_QUEUE with position when user is in queue', async () => {
            redisMock.zrank.mockResolvedValue(2); // rank 2 → position 3
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta())); // meta available

            const result = await service.getPosition(CAMPAIGN_ID, USER_ID);

            expect(result.status).toBe('IN_QUEUE');
            expect((result as { position: number }).position).toBe(3);
        });

        it('returns IN_QUEUE with fallback wait (position*5) when meta missing', async () => {
            redisMock.zrank.mockResolvedValue(9); // position 10
            redisMock.get.mockResolvedValue(null); // meta missing

            const result = await service.getPosition(CAMPAIGN_ID, USER_ID);

            expect(result.status).toBe('IN_QUEUE');
            expect((result as { estimatedWaitSeconds: number }).estimatedWaitSeconds).toBe(50); // 10 * 5
        });

        it('returns CHECKOUT_READY when user not in queue but token exists', async () => {
            redisMock.zrank.mockResolvedValue(null); // not in queue
            redisMock.exists.mockResolvedValue(1); // token exists

            const result = await service.getPosition(CAMPAIGN_ID, USER_ID);

            expect(result.status).toBe('CHECKOUT_READY');
        });

        it('returns NOT_IN_QUEUE when user has no rank and no token', async () => {
            redisMock.zrank.mockResolvedValue(null);
            redisMock.exists.mockResolvedValue(0);

            const result = await service.getPosition(CAMPAIGN_ID, USER_ID);

            expect(result.status).toBe('NOT_IN_QUEUE');
        });
    });

    // ── processBatch ──────────────────────────────────────────────────

    describe('processBatch', () => {
        function setupPipeline(checkoutSetResponses: unknown[] = []) {
            const pipeline = {
                set: jest.fn().mockReturnThis(),
                get: jest.fn().mockReturnThis(),
                exec: jest.fn().mockResolvedValue(checkoutSetResponses),
            };
            redisMock.pipeline.mockReturnValue(pipeline);
            return pipeline;
        }

        it('returns 0 when meta missing from Redis', async () => {
            redisMock.get.mockResolvedValue(null);

            const result = await service.processBatch(CAMPAIGN_ID);

            expect(result).toBe(0);
        });

        it('returns 0 when campaign status is not ACTIVE', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ status: FlashSaleCampaignStatus.ENDED })));

            const result = await service.processBatch(CAMPAIGN_ID);

            expect(result).toBe(0);
        });

        it('returns 0 when queue is empty (zpopmin returns [])', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zpopmin.mockResolvedValue([]);

            const result = await service.processBatch(CAMPAIGN_ID);

            expect(result).toBe(0);
        });

        it('pops users, sets checkout tokens, notifies via WS, returns count', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta({ queueBatchSize: 50 })));
            // zpopmin returns [member, score, member, score, ...]
            redisMock.zpopmin.mockResolvedValue([USER_ID, '1000', 'user-2', '1001']);
            setupPipeline([
                [null, 'OK'],
                [null, 'OK'],
            ]);
            redisMock.zcard.mockResolvedValue(98);
            // pipeline for broadcastStock
            const stockPipeline = {
                get: jest.fn().mockReturnThis(),
                exec: jest.fn().mockResolvedValue([[null, '7']]),
            };
            redisMock.pipeline
                .mockReturnValueOnce({ set: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) })
                .mockReturnValueOnce(stockPipeline);

            const result = await service.processBatch(CAMPAIGN_ID);

            expect(result).toBe(2);
            expect(gateway.notifyCheckoutReady).toHaveBeenCalledTimes(2);
        });

        it('calls broadcastQueueUpdate with remaining queue count after batch', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zpopmin.mockResolvedValue([USER_ID, '1000']);
            setupPipeline([[null, 'OK']]);
            redisMock.zcard.mockResolvedValue(42);
            const stockPipeline = {
                get: jest.fn().mockReturnThis(),
                exec: jest.fn().mockResolvedValue([[null, '5']]),
            };
            redisMock.pipeline
                .mockReturnValueOnce({ set: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([]) })
                .mockReturnValueOnce(stockPipeline);

            await service.processBatch(CAMPAIGN_ID);

            expect(gateway.broadcastQueueUpdate).toHaveBeenCalledWith(
                CAMPAIGN_ID,
                expect.objectContaining({ totalInQueue: 42, lastBatchSize: 1 }),
            );
        });

        it('sets checkout tokens with correct TTL', async () => {
            redisMock.get.mockResolvedValue(JSON.stringify(makeMeta()));
            redisMock.zpopmin.mockResolvedValue([USER_ID, '1000']);
            const pipeline = {
                set: jest.fn().mockReturnThis(),
                exec: jest.fn().mockResolvedValue([[null, 'OK']]),
            };
            redisMock.pipeline.mockReturnValueOnce(pipeline);
            redisMock.zcard.mockResolvedValue(0);
            const stockPipeline = {
                get: jest.fn().mockReturnThis(),
                exec: jest.fn().mockResolvedValue([]),
            };
            redisMock.pipeline.mockReturnValueOnce(stockPipeline);

            await service.processBatch(CAMPAIGN_ID);

            expect(pipeline.set).toHaveBeenCalledWith(
                expect.stringContaining(USER_ID),
                '1',
                'EX',
                CHECKOUT_TOKEN_TTL_SECONDS,
            );
        });
    });
});
