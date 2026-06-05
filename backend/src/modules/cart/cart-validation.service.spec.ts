import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { CartService } from './cart.service';
import { CartValidationService } from './cart-validation.service';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeSelectedItem(
    overrides: Partial<{
        id: string;
        skuId: string;
        quantity: number;
        price: Prisma.Decimal;
    }> = {},
) {
    return {
        id: overrides.id ?? 'item-1',
        skuId: overrides.skuId ?? 'sku-1',
        quantity: overrides.quantity ?? 2,
        price: overrides.price ?? new Prisma.Decimal('100.0000'),
    };
}

function makeSkuRecord(overrides: Record<string, unknown> = {}) {
    return {
        id: 'sku-1',
        status: 1,
        price: new Prisma.Decimal('100.0000'),
        product: {
            id: 'prod-1',
            deleted: 0,
            status: 1,
            shop: { id: 'shop-1', status: 1, deleted: 0 },
        },
        inventory: { totalStock: 50, reservedStock: 5 }, // available = 45
        ...overrides,
    };
}

const PRELOADED_CART = { id: 'cart-1' };

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('CartValidationService', () => {
    let service: CartValidationService;
    let prisma: DeepMockProxy<PrismaService>;
    let cartService: DeepMockProxy<CartService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        cartService = mockDeep<CartService>();

        const ref = await Test.createTestingModule({
            providers: [
                CartValidationService,
                { provide: PrismaService, useValue: prisma },
                { provide: CartService, useValue: cartService },
            ],
        }).compile();

        service = ref.get(CartValidationService);
    });

    // ── Empty cart ────────────────────────────────────────────────────────────

    describe('validateCart — empty selected items', () => {
        it('returns ok=false with a blocking SKU_INACTIVE issue when no items selected', async () => {
            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking).toHaveLength(1);
            expect(result.blocking[0].kind).toBe('SKU_INACTIVE');
            expect(result.warnings).toHaveLength(0);
        });

        it('falls back to DB when no preloaded data', async () => {
            cartService.getOrCreateCart.mockResolvedValue({
                id: 'cart-1',
                userId: 'user-1',
                status: 'ACTIVE',
                createdAt: new Date(),
                updatedAt: new Date(),
                expiresAt: null,
            } as never);
            prisma.cartItem.findMany.mockResolvedValue([]);

            const result = await service.validateCart('user-1');

            expect(cartService.getOrCreateCart).toHaveBeenCalledWith('user-1');
            expect(result.ok).toBe(false);
        });
    });

    // ── Happy path ────────────────────────────────────────────────────────────

    describe('validateCart — all items valid', () => {
        it('returns ok=true, no blocking, no warnings when everything is clean', async () => {
            const items = [makeSelectedItem()];
            prisma.productSku.findMany.mockResolvedValue([makeSkuRecord()] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: items,
            });

            expect(result.ok).toBe(true);
            expect(result.blocking).toHaveLength(0);
            expect(result.warnings).toHaveLength(0);
            expect(result.latestPrices['item-1']).toBe('100.0000');
        });

        it('de-duplicates SKU IDs before batch query', async () => {
            const items = [
                makeSelectedItem({ id: 'item-1', skuId: 'sku-1' }),
                makeSelectedItem({ id: 'item-2', skuId: 'sku-1' }), // same SKU
            ];
            prisma.productSku.findMany.mockResolvedValue([makeSkuRecord()] as never);

            await service.validateCart('user-1', { cart: PRELOADED_CART, selectedItems: items });

            // findMany should have been called with { id: { in: ['sku-1'] } } (deduplicated)
            const callArgs = prisma.productSku.findMany.mock.calls[0][0] as { where: { id: { in: string[] } } };
            expect(callArgs.where.id.in).toHaveLength(1);
        });
    });

    // ── Blocking cases ────────────────────────────────────────────────────────

    describe('validateCart — blocking issues', () => {
        it('blocks with SKU_INACTIVE when SKU is missing from DB', async () => {
            prisma.productSku.findMany.mockResolvedValue([]); // SKU not found

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('SKU_INACTIVE');
            expect(result.blocking[0].severity).toBe('BLOCKING');
            // latestPrices not set for missing SKU
            expect(result.latestPrices['item-1']).toBeUndefined();
        });

        it('blocks with SKU_INACTIVE when SKU status is not 1', async () => {
            prisma.productSku.findMany.mockResolvedValue([makeSkuRecord({ status: 0 })] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('SKU_INACTIVE');
        });

        it('blocks with PRODUCT_DELETED when product.deleted = 1', async () => {
            const sku = makeSkuRecord({
                product: { id: 'p1', deleted: 1, status: 1, shop: { id: 'shop-1', status: 1, deleted: 0 } },
            });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('PRODUCT_DELETED');
        });

        it('blocks with PRODUCT_DELETED when product.status != 1', async () => {
            const sku = makeSkuRecord({
                product: { id: 'p1', deleted: 0, status: 0, shop: { id: 'shop-1', status: 1, deleted: 0 } },
            });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('PRODUCT_DELETED');
        });

        it('blocks with SHOP_INACTIVE when shop.status != 1', async () => {
            const sku = makeSkuRecord({
                product: { id: 'p1', deleted: 0, status: 1, shop: { id: 'shop-1', status: 0, deleted: 0 } },
            });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('SHOP_INACTIVE');
        });

        it('blocks with SHOP_INACTIVE when shop.deleted = 1', async () => {
            const sku = makeSkuRecord({
                product: { id: 'p1', deleted: 0, status: 1, shop: { id: 'shop-1', status: 1, deleted: 1 } },
            });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('SHOP_INACTIVE');
        });

        it('blocks with OUT_OF_STOCK when available = 0', async () => {
            const sku = makeSkuRecord({ inventory: { totalStock: 5, reservedStock: 5 } }); // available = 0
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ quantity: 1 })],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('OUT_OF_STOCK');
        });

        it('blocks with OUT_OF_STOCK when inventory is null', async () => {
            const sku = makeSkuRecord({ inventory: null });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ quantity: 1 })],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('OUT_OF_STOCK');
        });

        it('blocks with QUANTITY_EXCEEDS_STOCK when quantity > available', async () => {
            // available = 10 - 8 = 2, requesting 3
            const sku = makeSkuRecord({ inventory: { totalStock: 10, reservedStock: 8 } });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ quantity: 3 })],
            });

            expect(result.ok).toBe(false);
            expect(result.blocking[0].kind).toBe('QUANTITY_EXCEEDS_STOCK');
            expect(result.blocking[0].details).toMatchObject({ requested: 3, available: 2 });
        });

        it('allows quantity exactly equal to available (boundary)', async () => {
            // available = 10 - 7 = 3, requesting exactly 3
            const sku = makeSkuRecord({ inventory: { totalStock: 10, reservedStock: 7 } });
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ quantity: 3 })],
            });

            expect(result.ok).toBe(true);
        });
    });

    // ── Warning cases ─────────────────────────────────────────────────────────

    describe('validateCart — price change warnings', () => {
        it('emits PRICE_INCREASED warning when current price > snapshot price', async () => {
            const sku = makeSkuRecord({ price: new Prisma.Decimal('150.0000') }); // price went up
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ price: new Prisma.Decimal('100.0000') })],
            });

            expect(result.ok).toBe(true); // price change is NOT blocking
            expect(result.warnings).toHaveLength(1);
            expect(result.warnings[0].kind).toBe('PRICE_INCREASED');
            expect(result.warnings[0].severity).toBe('WARNING');
            expect(result.warnings[0].details?.oldPrice).toBe('100.0000');
            expect(result.warnings[0].details?.newPrice).toBe('150.0000');
        });

        it('emits PRICE_DECREASED warning when current price < snapshot price', async () => {
            const sku = makeSkuRecord({ price: new Prisma.Decimal('80.0000') }); // price went down
            prisma.productSku.findMany.mockResolvedValue([sku] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ price: new Prisma.Decimal('100.0000') })],
            });

            expect(result.ok).toBe(true);
            expect(result.warnings).toHaveLength(1);
            expect(result.warnings[0].kind).toBe('PRICE_DECREASED');
        });

        it('does NOT emit price warning when price is unchanged', async () => {
            prisma.productSku.findMany.mockResolvedValue([makeSkuRecord()] as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem({ price: new Prisma.Decimal('100.0000') })],
            });

            expect(result.ok).toBe(true);
            expect(result.warnings).toHaveLength(0);
        });

        it('can have both blocking issues and warnings for different items', async () => {
            const items = [
                makeSelectedItem({ id: 'item-1', skuId: 'sku-1', price: new Prisma.Decimal('100') }),
                makeSelectedItem({ id: 'item-2', skuId: 'sku-2', price: new Prisma.Decimal('200') }),
            ];
            const skus = [
                makeSkuRecord(), // sku-1: valid, price unchanged
                {
                    ...makeSkuRecord(),
                    id: 'sku-2',
                    price: new Prisma.Decimal('250'),
                    inventory: { totalStock: 0, reservedStock: 0 },
                }, // out of stock + price up
            ];
            prisma.productSku.findMany.mockResolvedValue(skus as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: items,
            });

            // sku-2 is out of stock → blocking (price warning skipped by `continue`)
            expect(result.ok).toBe(false);
            expect(result.blocking).toHaveLength(1);
            expect(result.blocking[0].skuId).toBe('sku-2');
            // sku-1 is valid, no warnings
            expect(result.warnings).toHaveLength(0);
        });
    });

    // ── latestPrices map ──────────────────────────────────────────────────────

    describe('validateCart — latestPrices', () => {
        it('populates latestPrices for valid items', async () => {
            const items = [
                makeSelectedItem({ id: 'item-1', skuId: 'sku-1' }),
                makeSelectedItem({ id: 'item-2', skuId: 'sku-2' }),
            ];
            const skus = [makeSkuRecord(), { ...makeSkuRecord(), id: 'sku-2', price: new Prisma.Decimal('200.5000') }];
            prisma.productSku.findMany.mockResolvedValue(skus as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: items,
            });

            expect(result.latestPrices['item-1']).toBe('100.0000');
            expect(result.latestPrices['item-2']).toBe('200.5000');
        });

        it('does NOT include latestPrice for items whose SKU is missing', async () => {
            prisma.productSku.findMany.mockResolvedValue([]); // no SKUs returned

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: [makeSelectedItem()],
            });

            expect(result.latestPrices).not.toHaveProperty('item-1');
        });
    });

    // ── Multi-item mixed scenarios ─────────────────────────────────────────────

    describe('validateCart — multi-item mixed scenarios', () => {
        it('collects blocking issues from multiple items', async () => {
            const items = [
                makeSelectedItem({ id: 'item-1', skuId: 'sku-1' }),
                makeSelectedItem({ id: 'item-2', skuId: 'sku-2' }),
                makeSelectedItem({ id: 'item-3', skuId: 'sku-3' }),
            ];
            const skus = [
                { ...makeSkuRecord(), id: 'sku-1', status: 0 }, // inactive
                { ...makeSkuRecord(), id: 'sku-2' }, // valid
                // sku-3 missing from DB
            ];
            prisma.productSku.findMany.mockResolvedValue(skus as never);

            const result = await service.validateCart('user-1', {
                cart: PRELOADED_CART,
                selectedItems: items,
            });

            expect(result.ok).toBe(false);
            expect(result.blocking).toHaveLength(2); // sku-1 inactive + sku-3 missing
        });
    });
});
