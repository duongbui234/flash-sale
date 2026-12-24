import { describe, it, expect, beforeEach } from '@jest/globals';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { EventBus } from '@nestjs/cqrs';
import { Queue } from 'bullmq';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';
import { Prisma } from 'src/generated/prisma/client';
import { CartService } from '@modules/cart/cart.service';
import { CartValidationService } from '@modules/cart/cart-validation.service';
import { StockService } from '@modules/stock/stock.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { VoucherService } from '@modules/voucher/voucher.service';
import { CheckoutService } from './checkout.service';
import { CheckoutDto } from './dto/checkout.dto';

interface StoredOrder {
    id: string;
    groupId: string;
    userId: string;
    shopId: string;
    idempotencyKey: string;
    totalPrice: Prisma.Decimal;
    items: unknown[];
}

// Prisma 7.10 dịch `startsWith` thành `LIKE ($1 || '%')` và KHÔNG thoát `%`/`_` trong $1
// (đã đo bằng log truy vấn trên Postgres thật). Bảng giả này khớp đúng như vậy.
function likeStartsWith(value: string, prefix: string): boolean {
    const pattern = prefix
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/%/g, '.*')
        .replace(/_/g, '.');
    return new RegExp(`^${pattern}`, 's').test(value);
}

describe('CheckoutService — idempotency theo user (spec §5.1)', () => {
    let service: CheckoutService;
    let prisma: DeepMockProxy<PrismaService>;
    let cart: DeepMockProxy<CartService>;
    let table: StoredOrder[];

    const dto = { shippingAddress: { line1: 'x' } } as unknown as CheckoutDto;

    beforeEach(() => {
        table = [];
        prisma = mockDeep<PrismaService>();
        cart = mockDeep<CartService>();
        const cartValidation = mockDeep<CartValidationService>();

        prisma.order.findMany.mockImplementation(((args: { where: { idempotencyKey: { startsWith: string } } }) =>
            Promise.resolve(
                table.filter((o) => likeStartsWith(o.idempotencyKey, args.where.idempotencyKey.startsWith)),
            )) as never);
        cart.getOrCreateCart.mockResolvedValue({ id: 'cart-1' } as never);
        prisma.cartItem.findMany.mockResolvedValue([
            { skuId: 'sku-1', shopId: 'shop-1', shopName: 'Shop 1', price: new Prisma.Decimal(1000), quantity: 1 },
        ] as never);
        cartValidation.validateCart.mockResolvedValue({ ok: true } as never);

        const tx = mockDeep<Prisma.TransactionClient>();
        tx.order.create.mockImplementation(((args: { data: Omit<StoredOrder, 'items'> }) => {
            const order = { ...args.data, items: [], createdAt: new Date(), currencyCode: 'VND' } as StoredOrder;
            table.push(order);
            return Promise.resolve(order);
        }) as never);
        prisma.$transaction.mockImplementation((cb: (t: typeof tx) => Promise<unknown>) => cb(tx));

        service = new CheckoutService(
            prisma,
            mockDeep<AuditService>(),
            cart,
            cartValidation,
            mockDeep<StockService>(),
            mockDeep<OutboxWriterService>(),
            mockDeep<EventBus>(),
            mockDeep<VoucherService>(),
            mockDeep<Queue>(),
        );
    });

    it('lưu idempotency_key dạng <userId>:<key>_<shopId>', async () => {
        await service.checkout('user-a', dto, 'k1');
        expect(table.map((o) => o.idempotencyKey)).toEqual(['user-a:k1_shop-1']);
    });

    it('hai user cùng key ⇒ hai bộ đơn riêng', async () => {
        const a = await service.checkout('user-a', dto, 'same-key');
        const b = await service.checkout('user-b', dto, 'same-key');

        expect(b.groupId).not.toBe(a.groupId);
        expect(table).toHaveLength(2);
        expect(b.orders.map((o) => o.userId)).toEqual(['user-b']);
    });

    it('cùng user cùng key ⇒ trả lại groupId cũ, không tạo đơn mới', async () => {
        const first = await service.checkout('user-a', dto, 'same-key');
        cart.getOrCreateCart.mockClear();

        const replay = await service.checkout('user-a', dto, 'same-key');

        expect(replay.groupId).toBe(first.groupId);
        expect(table).toHaveLength(1);
        expect(cart.getOrCreateCart).not.toHaveBeenCalled();
    });

    it.each(['a%', 'a_'])('key "%s" không khớp đơn của key "ab" cùng user', async (key) => {
        const ab = await service.checkout('user-a', dto, 'ab');

        const other = await service.checkout('user-a', dto, key);

        expect(other.groupId).not.toBe(ab.groupId);
        expect(table.map((o) => o.idempotencyKey)).toEqual(['user-a:ab_shop-1', `user-a:${key}_shop-1`]);
    });

    it.each([
        ['a_x', 'a'],
        ['a', 'a_x'],
    ])('key "%s" rồi key "%s" cùng user ⇒ hai bộ đơn riêng', async (firstKey, secondKey) => {
        const first = await service.checkout('user-a', dto, firstKey);

        const second = await service.checkout('user-a', dto, secondKey);

        expect(second.groupId).not.toBe(first.groupId);
        expect(table.map((o) => o.idempotencyKey)).toEqual([`user-a:${firstKey}_shop-1`, `user-a:${secondKey}_shop-1`]);
    });

    it('có cả key "a_x" và "a": replay key "a" chỉ trả bộ đơn của "a", không cộng tiền nhóm kia', async () => {
        await service.checkout('user-a', dto, 'a_x');
        const a = await service.checkout('user-a', dto, 'a');

        const replay = await service.checkout('user-a', dto, 'a');

        expect(replay.groupId).toBe(a.groupId);
        expect(replay.orders.map((o) => o.idempotencyKey)).toEqual(['user-a:a_shop-1']);
        expect(replay.totalAmount).toBe(a.totalAmount);
        expect(table).toHaveLength(2);
    });
});
