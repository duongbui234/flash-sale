/**
 * Order Lifecycle Integration Test
 *
 * Boots the real AppModule in-process. Calls OrderService transition() directly.
 * Asserts DB state via PrismaService after each transition.
 */
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from 'src/app.module';
import { OrderService } from 'src/modules/order/order.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { OrderStatus, Prisma } from 'src/generated/prisma/client';

// Fixed IDs from seed-test.ts
const BUYER_ID = 'aaaaaaaa-0000-0000-0000-000000000001';
const SELLER_ID = 'aaaaaaaa-0000-0000-0000-000000000002';
const SHOP_ID = 'bbbbbbbb-0000-0000-0000-000000000001';
const SKU_ID = 'cccccccc-0000-0000-0000-000000000002';

describe('Order lifecycle (integration)', () => {
    let app: INestApplication;
    let orderService: OrderService;
    let prisma: PrismaService;

    beforeAll(async () => {
        const moduleRef: TestingModule = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        app = moduleRef.createNestApplication();
        await app.init();

        orderService = moduleRef.get(OrderService);
        prisma = moduleRef.get(PrismaService);
    }, 90000);

    afterAll(async () => {
        await app.close();
    });

    async function createTestOrder(): Promise<string> {
        const order = await prisma.order.create({
            data: {
                orderNumber: `TEST-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                userId: BUYER_ID,
                shopId: SHOP_ID,
                shopName: 'Test Shop',
                subTotal: new Prisma.Decimal(100000),
                shippingFee: new Prisma.Decimal(0),
                discount: new Prisma.Decimal(0),
                totalPrice: new Prisma.Decimal(100000),
                currencyCode: 'VND',
                shippingAddress: { street: '123 Test St', city: 'HCM' },
                status: OrderStatus.PENDING,
                items: {
                    create: {
                        skuId: SKU_ID,
                        price: new Prisma.Decimal(100000),
                        quantity: 1,
                    },
                },
            },
        });
        return order.id;
    }

    it('creates order with correct totals', async () => {
        const orderId = await createTestOrder();
        const order = await prisma.order.findUniqueOrThrow({
            where: { id: orderId },
            include: { items: true },
        });

        expect(order.status).toBe(OrderStatus.PENDING);
        expect(order.totalPrice.toString()).toBe('100000');
        expect(order.items).toHaveLength(1);
        expect(order.items[0]?.skuId).toBe(SKU_ID);
        expect(order.items[0]?.quantity).toBe(1);
    });

    it('transitions state PENDING → PAID', async () => {
        const orderId = await createTestOrder();

        const result = await orderService.transition({
            orderId,
            toStatus: OrderStatus.PAID,
            changedBy: SELLER_ID,
            reason: 'payment received',
        });

        expect(result.fromStatus).toBe(OrderStatus.PENDING);
        expect(result.toStatus).toBe(OrderStatus.PAID);
        expect(result.version).toBeGreaterThan(0);

        // Verify DB state
        const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
        expect(order.status).toBe(OrderStatus.PAID);

        // Verify history row created
        const history = await prisma.orderStatusHistory.findFirst({
            where: { orderId, toStatus: OrderStatus.PAID },
        });
        expect(history).not.toBeNull();
        expect(history?.fromStatus).toBe(OrderStatus.PENDING);
        expect(history?.changedBy).toBe(SELLER_ID);
    });

    it('transitions PENDING → CANCELLED', async () => {
        const orderId = await createTestOrder();

        await orderService.transition({
            orderId,
            toStatus: OrderStatus.CANCELLED,
            changedBy: BUYER_ID,
            reason: 'buyer cancelled',
        });

        const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
        expect(order.status).toBe(OrderStatus.CANCELLED);
    });

    it('rejects invalid state transition PENDING → SHIPPED', async () => {
        const orderId = await createTestOrder();

        await expect(
            orderService.transition({
                orderId,
                toStatus: OrderStatus.SHIPPED,
                changedBy: SELLER_ID,
            }),
        ).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'INVALID_ORDER_TRANSITION' }),
        });

        // Order status unchanged
        const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
        expect(order.status).toBe(OrderStatus.PENDING);
    });

    it('rejects transition from terminal state CANCELLED → PAID', async () => {
        const orderId = await createTestOrder();

        // First cancel it
        await orderService.transition({
            orderId,
            toStatus: OrderStatus.CANCELLED,
            changedBy: 'SYSTEM',
        });

        // Then try to transition from terminal state
        await expect(
            orderService.transition({
                orderId,
                toStatus: OrderStatus.PAID,
                changedBy: 'SYSTEM',
            }),
        ).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'INVALID_ORDER_TRANSITION' }),
        });
    });

    it('rejects non-existent order', async () => {
        await expect(
            orderService.transition({
                orderId: '00000000-0000-0000-0000-000000000000',
                toStatus: OrderStatus.PAID,
                changedBy: 'SYSTEM',
            }),
        ).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'ORDER_NOT_FOUND' }),
        });
    });
});
