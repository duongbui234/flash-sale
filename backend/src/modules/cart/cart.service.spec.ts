import { describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Cart, CartItem, CartStatus, Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/core/database/prisma.service';
import { AuditService } from 'src/core/audit/audit.service';
import { CartService } from './cart.service';

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeCart(overrides: Partial<Cart> = {}): Cart {
    return {
        id: 'cart-1',
        userId: 'user-1',
        status: CartStatus.ACTIVE,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        expiresAt: null,
        sessionId: null,
        ...overrides,
    };
}

function makeCartItem(overrides: Partial<CartItem & { cart: Cart }> = {}): CartItem & { cart: Cart } {
    return {
        id: 'item-1',
        cartId: 'cart-1',
        shopId: 'shop-1',
        shopName: 'Test Shop',
        skuId: 'sku-1',
        skuInfo: {},
        productImg: null,
        price: new Prisma.Decimal('100.0000'),
        quantity: 2,
        isSelected: true,
        version: 0,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        cart: makeCart(),
        ...overrides,
    };
}

function makeSku(overrides: Record<string, unknown> = {}) {
    return {
        id: 'sku-1',
        status: 1,
        price: new Prisma.Decimal('100.0000'),
        attributes: { size: 'M' },
        product: {
            id: 'prod-1',
            shopId: 'shop-1',
            deleted: 0,
            status: 1,
            shop: { id: 'shop-1', name: 'Test Shop', status: 1, deleted: 0 },
        },
        inventory: { totalStock: 50, reservedStock: 10 },
        ...overrides,
    };
}

// ── Test Suite ────────────────────────────────────────────────────────────────

describe('CartService', () => {
    let service: CartService;
    let prisma: DeepMockProxy<PrismaService>;
    let audit: DeepMockProxy<AuditService>;

    beforeEach(async () => {
        prisma = mockDeep<PrismaService>();
        audit = mockDeep<AuditService>();

        const ref = await Test.createTestingModule({
            providers: [
                CartService,
                { provide: PrismaService, useValue: prisma },
                { provide: AuditService, useValue: audit },
            ],
        }).compile();

        service = ref.get(CartService);
    });

    // ── getOrCreateCart ──────────────────────────────────────────────────────

    describe('getOrCreateCart', () => {
        it('returns existing ACTIVE cart when one exists', async () => {
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);

            const result = await service.getOrCreateCart('user-1');

            expect(result).toBe(cart);
            expect(prisma.cart.create).not.toHaveBeenCalled();
        });

        it('creates a new cart when none exists', async () => {
            const newCart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(null);
            prisma.cart.create.mockResolvedValue(newCart);

            const result = await service.getOrCreateCart('user-1');

            expect(result).toBe(newCart);
            expect(prisma.cart.create).toHaveBeenCalledWith({
                data: { userId: 'user-1', status: CartStatus.ACTIVE },
            });
        });

        it('uses provided transaction client instead of prisma', async () => {
            const tx = mockDeep<Prisma.TransactionClient>();
            const cart = makeCart();
            tx.cart.findFirst.mockResolvedValue(cart);

            const result = await service.getOrCreateCart('user-1', tx);

            expect(result).toBe(cart);
            expect(prisma.cart.findFirst).not.toHaveBeenCalled();
        });
    });

    // ── getCartSummary ───────────────────────────────────────────────────────

    describe('getCartSummary', () => {
        it('returns empty cart summary with no items', async () => {
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);
            prisma.cartItem.findMany.mockResolvedValue([]);

            const result = await service.getCartSummary('user-1');

            expect(result.cartId).toBe('cart-1');
            expect(result.totalItemCount).toBe(0);
            expect(result.selectedItemCount).toBe(0);
            expect(result.selectedSubtotal).toBe('0.0000');
            expect(result.shops).toHaveLength(0);
        });

        it('returns cart summary with items grouped by shop', async () => {
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);
            const items = [
                makeCartItem({
                    id: 'item-1',
                    shopId: 'shop-1',
                    price: new Prisma.Decimal('100'),
                    quantity: 2,
                    isSelected: true,
                }),
                makeCartItem({
                    id: 'item-2',
                    shopId: 'shop-1',
                    price: new Prisma.Decimal('50'),
                    quantity: 1,
                    isSelected: false,
                }),
            ];
            prisma.cartItem.findMany.mockResolvedValue(items);

            const result = await service.getCartSummary('user-1');

            expect(result.totalItemCount).toBe(2);
            expect(result.selectedItemCount).toBe(1);
            expect(result.selectedSubtotal).toBe('200.0000');
            expect(result.shops).toHaveLength(1);
        });

        it('computes selectedSubtotal correctly using Decimal (no float drift)', async () => {
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);
            const items = [
                makeCartItem({ id: 'item-1', price: new Prisma.Decimal('0.1'), quantity: 3, isSelected: true }),
                makeCartItem({
                    id: 'item-2',
                    shopId: 'shop-2',
                    price: new Prisma.Decimal('0.2'),
                    quantity: 1,
                    isSelected: true,
                }),
            ];
            prisma.cartItem.findMany.mockResolvedValue(items);

            const result = await service.getCartSummary('user-1');
            // 0.1*3 + 0.2*1 = 0.5 — Decimal avoids float drift (JS 0.1+0.1+0.1 ≠ 0.3)
            expect(result.selectedSubtotal).toBe('0.5000');
        });
    });

    // ── addItem ──────────────────────────────────────────────────────────────

    describe('addItem', () => {
        beforeEach(() => {
            // Default: $transaction calls the callback with a tx mock
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                const cart = makeCart();
                const sku = makeSku();
                tx.cart.findFirst.mockResolvedValue(cart);
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                tx.cartItem.findFirst.mockResolvedValue(null); // no existing item
                tx.cartItem.count.mockResolvedValue(0);
                tx.cartItem.create.mockResolvedValue(makeCartItem());
                return fn(tx);
            });

            // After addItem, getCartSummary calls getOrCreateCart + cartItem.findMany
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);
            prisma.cartItem.findMany.mockResolvedValue([]);
            audit.log.mockReturnValue(undefined);
        });

        it('inserts new item when SKU not in cart', async () => {
            const result = await service.addItem('user-1', 'sku-1', 1);
            expect(result).toBeDefined();
            expect(result.cartId).toBe('cart-1');
        });

        it('increments quantity for existing item', async () => {
            const existingItem = makeCartItem({ quantity: 3, version: 2 });
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                const cart = makeCart();
                const sku = makeSku();
                tx.cart.findFirst.mockResolvedValue(cart);
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                tx.cartItem.findFirst.mockResolvedValue(existingItem);
                tx.cartItem.updateMany.mockResolvedValue({ count: 1 });
                return fn(tx);
            });

            await service.addItem('user-1', 'sku-1', 2);
            // quantity: 3+2=5, available=40 → no conflict
        });

        it('throws BadRequestException for quantity 0', async () => {
            await expect(service.addItem('user-1', 'sku-1', 0)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException for quantity > MAX_QUANTITY_PER_ITEM (99)', async () => {
            await expect(service.addItem('user-1', 'sku-1', 100)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException for non-integer quantity', async () => {
            await expect(service.addItem('user-1', 'sku-1', 1.5)).rejects.toThrow(BadRequestException);
        });

        it('throws NotFoundException when SKU does not exist', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                tx.productSku.findUnique.mockResolvedValue(null);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(NotFoundException);
        });

        it('throws BadRequestException when SKU is inactive (status != 1)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                tx.productSku.findUnique.mockResolvedValue(makeSku({ status: 0 }) as never);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when product is deleted', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                const sku = makeSku({
                    product: {
                        id: 'p1',
                        shopId: 'shop-1',
                        deleted: 1,
                        status: 1,
                        shop: { id: 'shop-1', name: 'S', status: 1, deleted: 0 },
                    },
                });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when product is inactive (status != 1)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                const sku = makeSku({
                    product: {
                        id: 'p1',
                        shopId: 'shop-1',
                        deleted: 0,
                        status: 0,
                        shop: { id: 'shop-1', name: 'S', status: 1, deleted: 0 },
                    },
                });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when shop is inactive', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                const sku = makeSku({
                    product: {
                        id: 'p1',
                        shopId: 'shop-1',
                        deleted: 0,
                        status: 1,
                        shop: { id: 'shop-1', name: 'S', status: 0, deleted: 0 },
                    },
                });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequestException when shop is deleted', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                const sku = makeSku({
                    product: {
                        id: 'p1',
                        shopId: 'shop-1',
                        deleted: 0,
                        status: 1,
                        shop: { id: 'shop-1', name: 'S', status: 1, deleted: 1 },
                    },
                });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(BadRequestException);
        });

        it('throws ConflictException when quantity exceeds available stock (new item)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                // available = totalStock(5) - reservedStock(3) = 2
                const sku = makeSku({ inventory: { totalStock: 5, reservedStock: 3 } });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                tx.cartItem.findFirst.mockResolvedValue(null);
                tx.cartItem.count.mockResolvedValue(0);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 3)).rejects.toThrow(ConflictException);
        });

        it('throws ConflictException when combined quantity exceeds stock (existing item)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                // available = 5
                const sku = makeSku({ inventory: { totalStock: 8, reservedStock: 3 } });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                // existing 4 + add 2 = 6 > 5
                tx.cartItem.findFirst.mockResolvedValue(makeCartItem({ quantity: 4 }));
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 2)).rejects.toThrow(ConflictException);
        });

        it('throws ConflictException on version conflict (existing item)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                tx.productSku.findUnique.mockResolvedValue(makeSku() as never);
                tx.cartItem.findFirst.mockResolvedValue(makeCartItem({ quantity: 1 }));
                // updateMany returns count=0 → version conflict
                tx.cartItem.updateMany.mockResolvedValue({ count: 0 });
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(ConflictException);
        });

        it('throws ConflictException when cart is not ACTIVE', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart({ status: CartStatus.CHECKOUT }));
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(ConflictException);
        });

        it('throws BadRequestException when item limit is reached (100 items)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                tx.productSku.findUnique.mockResolvedValue(makeSku() as never);
                tx.cartItem.findFirst.mockResolvedValue(null);
                tx.cartItem.count.mockResolvedValue(100); // at limit
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(BadRequestException);
        });

        it('allows adding exactly MAX_QUANTITY_PER_ITEM (99)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                tx.productSku.findUnique.mockResolvedValue(
                    makeSku({ inventory: { totalStock: 200, reservedStock: 0 } }) as never,
                );
                tx.cartItem.findFirst.mockResolvedValue(null);
                tx.cartItem.count.mockResolvedValue(0);
                tx.cartItem.create.mockResolvedValue(makeCartItem({ quantity: 99 }));
                return fn(tx);
            });

            const result = await service.addItem('user-1', 'sku-1', 99);
            expect(result).toBeDefined();
        });

        it('returns zero available when inventory is null', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findFirst.mockResolvedValue(makeCart());
                // inventory: null → available = 0 → any qty > 0 throws
                const sku = makeSku({ inventory: null });
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                tx.cartItem.findFirst.mockResolvedValue(null);
                tx.cartItem.count.mockResolvedValue(0);
                return fn(tx);
            });

            await expect(service.addItem('user-1', 'sku-1', 1)).rejects.toThrow(ConflictException);
        });
    });

    // ── updateItemQuantity ───────────────────────────────────────────────────

    describe('updateItemQuantity', () => {
        function setupUpdateTx(
            overrides: {
                item?: CartItem & { cart: Cart };
                sku?: Record<string, unknown> | null;
                updateCount?: number;
            } = {},
        ) {
            const item = overrides.item ?? makeCartItem();
            const sku = overrides.sku !== undefined ? overrides.sku : makeSku();
            const updateCount = overrides.updateCount ?? 1;

            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(item);
                tx.productSku.findUnique.mockResolvedValue(sku as never);
                tx.cartItem.updateMany.mockResolvedValue({ count: updateCount });
                return fn(tx);
            });
            prisma.cart.findFirst.mockResolvedValue(makeCart());
            prisma.cartItem.findMany.mockResolvedValue([]);
            audit.log.mockReturnValue(undefined);
        }

        it('updates quantity successfully', async () => {
            setupUpdateTx();
            const result = await service.updateItemQuantity('user-1', 'item-1', 5, 0);
            expect(result).toBeDefined();
        });

        it('throws BadRequestException for quantity 0', async () => {
            await expect(service.updateItemQuantity('user-1', 'item-1', 0, 0)).rejects.toThrow(BadRequestException);
        });

        it('throws NotFoundException when item does not exist', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(null);
                return fn(tx);
            });

            await expect(service.updateItemQuantity('user-1', 'item-1', 1, 0)).rejects.toThrow(NotFoundException);
        });

        it('throws ForbiddenException when item belongs to another user', async () => {
            setupUpdateTx({ item: makeCartItem({ cart: makeCart({ userId: 'other-user' }) }) });

            await expect(service.updateItemQuantity('user-1', 'item-1', 1, 0)).rejects.toThrow(ForbiddenException);
        });

        it('throws ConflictException when cart is locked', async () => {
            setupUpdateTx({ item: makeCartItem({ cart: makeCart({ status: CartStatus.CONVERTED }) }) });

            await expect(service.updateItemQuantity('user-1', 'item-1', 1, 0)).rejects.toThrow(ConflictException);
        });

        it('throws NotFoundException when SKU disappeared', async () => {
            setupUpdateTx({ sku: null });

            await expect(service.updateItemQuantity('user-1', 'item-1', 1, 0)).rejects.toThrow(NotFoundException);
        });

        it('throws ConflictException when quantity exceeds available stock', async () => {
            // available = 5 - 4 = 1, requesting 2
            setupUpdateTx({ sku: makeSku({ inventory: { totalStock: 5, reservedStock: 4 } }) });

            await expect(service.updateItemQuantity('user-1', 'item-1', 2, 0)).rejects.toThrow(ConflictException);
        });

        it('throws ConflictException on version conflict', async () => {
            setupUpdateTx({ updateCount: 0 });

            await expect(service.updateItemQuantity('user-1', 'item-1', 1, 99)).rejects.toThrow(ConflictException);
        });

        it('allows quantity exactly equal to available stock (boundary)', async () => {
            setupUpdateTx({ sku: makeSku({ inventory: { totalStock: 5, reservedStock: 2 } }) }); // available=3

            const result = await service.updateItemQuantity('user-1', 'item-1', 3, 0);
            expect(result).toBeDefined();
        });
    });

    // ── removeItem ───────────────────────────────────────────────────────────

    describe('removeItem', () => {
        it('removes item and returns updated summary', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(makeCartItem());
                tx.cartItem.delete.mockResolvedValue(makeCartItem());
                return fn(tx);
            });
            prisma.cart.findFirst.mockResolvedValue(makeCart());
            prisma.cartItem.findMany.mockResolvedValue([]);
            audit.log.mockReturnValue(undefined);

            const result = await service.removeItem('user-1', 'item-1');
            expect(result.totalItemCount).toBe(0);
        });

        it('throws NotFoundException when item not found', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(null);
                return fn(tx);
            });

            await expect(service.removeItem('user-1', 'item-1')).rejects.toThrow(NotFoundException);
        });

        it('throws ForbiddenException when item belongs to another user', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(makeCartItem({ cart: makeCart({ userId: 'attacker' }) }));
                return fn(tx);
            });

            await expect(service.removeItem('user-1', 'item-1')).rejects.toThrow(ForbiddenException);
        });

        it('throws ConflictException when cart is locked (ABANDONED)', async () => {
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(
                    makeCartItem({ cart: makeCart({ status: CartStatus.ABANDONED }) }),
                );
                return fn(tx);
            });

            await expect(service.removeItem('user-1', 'item-1')).rejects.toThrow(ConflictException);
        });
    });

    // ── toggleItemSelection ──────────────────────────────────────────────────

    describe('toggleItemSelection', () => {
        function setupToggleTx(overrides: { item?: CartItem & { cart: Cart }; updateCount?: number } = {}) {
            const item = overrides.item ?? makeCartItem();
            const updateCount = overrides.updateCount ?? 1;

            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cartItem.findUnique.mockResolvedValue(item);
                tx.cartItem.updateMany.mockResolvedValue({ count: updateCount });
                return fn(tx);
            });
            prisma.cart.findFirst.mockResolvedValue(makeCart());
            prisma.cartItem.findMany.mockResolvedValue([]);
        }

        it('deselects an item successfully', async () => {
            setupToggleTx();
            const result = await service.toggleItemSelection('user-1', 'item-1', false, 0);
            expect(result).toBeDefined();
        });

        it('selects an item successfully', async () => {
            setupToggleTx();
            const result = await service.toggleItemSelection('user-1', 'item-1', true, 0);
            expect(result).toBeDefined();
        });

        it('throws ConflictException on version conflict', async () => {
            setupToggleTx({ updateCount: 0 });
            await expect(service.toggleItemSelection('user-1', 'item-1', true, 5)).rejects.toThrow(ConflictException);
        });

        it('throws ForbiddenException when item belongs to another user', async () => {
            setupToggleTx({ item: makeCartItem({ cart: makeCart({ userId: 'other' }) }) });
            await expect(service.toggleItemSelection('user-1', 'item-1', true, 0)).rejects.toThrow(ForbiddenException);
        });

        it('throws ConflictException when cart is locked (CHECKOUT)', async () => {
            setupToggleTx({ item: makeCartItem({ cart: makeCart({ status: CartStatus.CHECKOUT }) }) });
            await expect(service.toggleItemSelection('user-1', 'item-1', true, 0)).rejects.toThrow(ConflictException);
        });
    });

    // ── clearCart ────────────────────────────────────────────────────────────

    describe('clearCart', () => {
        it('deletes all items and returns empty summary', async () => {
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findUnique.mockResolvedValue(cart);
                tx.cartItem.deleteMany.mockResolvedValue({ count: 3 });
                return fn(tx);
            });
            prisma.cartItem.findMany.mockResolvedValue([]);
            audit.log.mockReturnValue(undefined);

            const result = await service.clearCart('user-1');
            expect(result.totalItemCount).toBe(0);
        });

        it('throws ConflictException when cart is CONVERTED', async () => {
            const lockedCart = makeCart({ status: CartStatus.CONVERTED });
            prisma.cart.findFirst.mockResolvedValue(lockedCart);
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findUnique.mockResolvedValue(lockedCart);
                return fn(tx);
            });

            await expect(service.clearCart('user-1')).rejects.toThrow(ConflictException);
        });

        it('does nothing gracefully when cart disappears mid-flight', async () => {
            const cart = makeCart();
            prisma.cart.findFirst.mockResolvedValue(cart);
            prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
                const tx = mockDeep<Prisma.TransactionClient>();
                tx.cart.findUnique.mockResolvedValue(null); // disappeared
                return fn(tx);
            });
            prisma.cartItem.findMany.mockResolvedValue([]);
            audit.log.mockReturnValue(undefined);

            // Should not throw
            const result = await service.clearCart('user-1');
            expect(result).toBeDefined();
        });
    });
});
