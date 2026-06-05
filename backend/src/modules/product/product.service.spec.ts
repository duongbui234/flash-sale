import { describe, it, expect, beforeEach } from '@jest/globals';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mockDeep, DeepMockProxy } from 'jest-mock-extended';
import { Prisma } from 'src/generated/prisma/client';
import { ProductService } from './product.service';
import { ProductRepository } from './product.repository';
import { ShopRepository } from '../shop/shop.repository';
import { CategoryService } from '../category/category.service';
import { PrismaService } from 'src/core/database/prisma.service';
import { OutboxWriterService } from '@modules/outbox/outbox-writer.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { UpdateSkuDto } from './dto/update-sku.dto';
import { ListProductsDto } from './dto/list-products.dto';
import { Role } from 'src/shared/constants/role.constant';
import { encodeCursor } from 'src/shared/utils/cursor';

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeCreateDto(overrides: Partial<CreateProductDto> = {}): CreateProductDto {
    return {
        name: 'iPhone 15 Pro Max',
        categoryId: 'cat-uuid-1234',
        attributes: [{ name: 'Màu sắc', values: ['Đỏ', 'Xanh'] }],
        skus: [
            {
                sku: 'IP15-RED-128',
                price: 25_000_000,
                originalPrice: 27_000_000,
                attributes: { 'Màu sắc': 'Đỏ' },
                stock: 50,
            },
        ],
        ...overrides,
    };
}

function makeShop(overrides: Record<string, unknown> = {}) {
    return { id: 'shop-uuid-1', ownerId: 'user-1', status: 1, ...overrides };
}

function makeProduct(overrides: Record<string, unknown> = {}) {
    return {
        id: 'prod-uuid-1',
        name: 'iPhone 15',
        slug: 'iphone-15-abc123',
        shopId: 'shop-uuid-1',
        deleted: 0,
        createdAt: new Date('2026-01-01'),
        attributes: [{ name: 'Màu sắc', values: [] }],
        skus: [],
        ...overrides,
    };
}

// ─── test suite ──────────────────────────────────────────────────────────────

describe('ProductService', () => {
    let service: ProductService;
    let productRepo: DeepMockProxy<ProductRepository>;
    let shopRepo: DeepMockProxy<ShopRepository>;
    let categoryService: DeepMockProxy<CategoryService>;
    let prisma: DeepMockProxy<PrismaService>;
    let outbox: DeepMockProxy<OutboxWriterService>;

    beforeEach(async () => {
        productRepo = mockDeep<ProductRepository>();
        shopRepo = mockDeep<ShopRepository>();
        categoryService = mockDeep<CategoryService>();
        prisma = mockDeep<PrismaService>();
        outbox = mockDeep<OutboxWriterService>();

        const module = await Test.createTestingModule({
            providers: [
                ProductService,
                { provide: ProductRepository, useValue: productRepo },
                { provide: ShopRepository, useValue: shopRepo },
                { provide: CategoryService, useValue: categoryService },
                { provide: PrismaService, useValue: prisma },
                { provide: OutboxWriterService, useValue: outbox },
            ],
        }).compile();

        service = module.get(ProductService);
    });

    // ── helper: wire prisma.$transaction ─────────────────────────────────────
    // Create a fresh Prisma.TransactionClient mock and execute the callback with
    // it. This matches the pattern used in cart.service.spec.ts. The tx mock is
    // returned so callers can set up tx-specific expectations if needed.
    function wireTransaction(): DeepMockProxy<Prisma.TransactionClient> {
        const tx = mockDeep<Prisma.TransactionClient>();
        prisma.$transaction.mockImplementation(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
            fn(tx),
        );
        outbox.writeEvent.mockResolvedValue(undefined);
        return tx;
    }

    // =========================================================================
    // create
    // =========================================================================
    describe('create', () => {
        it('SELLER: resolves shopId from active shop and creates product', async () => {
            const shop = makeShop();
            const product = makeProduct();
            shopRepo.findActiveByOwnerId.mockResolvedValue(shop as never);
            wireTransaction();
            productRepo.createInTx.mockResolvedValue(product as never);

            const dto = makeCreateDto();
            const result = await service.create(dto, { id: 'user-1', role: Role.SELLER });

            expect(shopRepo.findActiveByOwnerId).toHaveBeenCalledWith('user-1');
            expect(productRepo.createInTx).toHaveBeenCalled();
            expect(outbox.writeEvent).toHaveBeenCalled();
            // The event payload is the second arg; tx (first arg) is the tx mock from $transaction.
            expect(outbox.writeEvent.mock.calls[0][1]).toMatchObject({ eventType: 'product.created' });
            expect(result).toBe(product);
        });

        it('SELLER: throws Forbidden when no active shop found', async () => {
            shopRepo.findActiveByOwnerId.mockResolvedValue(null);

            await expect(service.create(makeCreateDto(), { id: 'user-1', role: Role.SELLER })).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('ADMIN: creates product using supplied shopId', async () => {
            const shop = makeShop({ id: 'shop-admin-1' });
            const product = makeProduct({ shopId: 'shop-admin-1' });
            shopRepo.findById.mockResolvedValue(shop as never);
            wireTransaction();
            productRepo.createInTx.mockResolvedValue(product as never);

            const dto = makeCreateDto({ shopId: 'shop-admin-1' });
            const result = await service.create(dto, { id: 'admin-1', role: Role.ADMIN });

            expect(shopRepo.findById).toHaveBeenCalledWith('shop-admin-1');
            expect(result).toBe(product);
        });

        it('ADMIN: throws BadRequest when shopId is not provided', async () => {
            const dto = makeCreateDto({ shopId: undefined });

            await expect(service.create(dto, { id: 'admin-1', role: Role.ADMIN })).rejects.toThrow(BadRequestException);
        });

        it('ADMIN: throws NotFound when shop does not exist', async () => {
            shopRepo.findById.mockResolvedValue(null);

            const dto = makeCreateDto({ shopId: 'ghost-shop' });
            await expect(service.create(dto, { id: 'admin-1', role: Role.ADMIN })).rejects.toThrow(NotFoundException);
        });

        it('throws BadRequest when SKU attributes do not match declared attributes', async () => {
            const shop = makeShop();
            shopRepo.findActiveByOwnerId.mockResolvedValue(shop as never);

            const dto = makeCreateDto({
                attributes: [
                    { name: 'Màu sắc', values: ['Đỏ'] },
                    { name: 'Dung lượng', values: ['128GB'] },
                ],
                skus: [
                    {
                        sku: 'BAD-SKU',
                        price: 1000,
                        originalPrice: 1200,
                        attributes: { 'Màu sắc': 'Đỏ' }, // missing 'Dung lượng'
                        stock: 10,
                    },
                ],
            });

            await expect(service.create(dto, { id: 'user-1', role: Role.SELLER })).rejects.toThrow(BadRequestException);
        });

        it('passes when all SKU attribute keys match declared attributes', async () => {
            const shop = makeShop();
            const product = makeProduct();
            shopRepo.findActiveByOwnerId.mockResolvedValue(shop as never);
            wireTransaction();
            productRepo.createInTx.mockResolvedValue(product as never);

            const dto = makeCreateDto({
                attributes: [
                    { name: 'Màu sắc', values: ['Đỏ'] },
                    { name: 'Dung lượng', values: ['128GB'] },
                ],
                skus: [
                    {
                        sku: 'GOOD-SKU',
                        price: 1000,
                        originalPrice: 1200,
                        attributes: { 'Màu sắc': 'Đỏ', 'Dung lượng': '128GB' },
                        stock: 10,
                    },
                ],
            });

            await expect(service.create(dto, { id: 'user-1', role: Role.SELLER })).resolves.toBe(product);
        });

        it('emits product.created outbox event with correct payload', async () => {
            const shop = makeShop();
            const product = makeProduct({ id: 'new-prod-id' });
            shopRepo.findActiveByOwnerId.mockResolvedValue(shop as never);
            wireTransaction();
            productRepo.createInTx.mockResolvedValue(product as never);

            await service.create(makeCreateDto(), { id: 'user-1', role: Role.SELLER });

            expect(outbox.writeEvent).toHaveBeenCalled();
            expect(outbox.writeEvent.mock.calls[0][1]).toMatchObject({
                aggregateType: 'ProductWrite',
                aggregateId: 'new-prod-id',
                eventType: 'product.created',
                payload: { productId: 'new-prod-id' },
            });
        });
    });

    // =========================================================================
    // findAll
    // =========================================================================
    describe('findAll', () => {
        it('delegates to repository with page and limit', async () => {
            const result = { data: [], total: 0 };
            productRepo.findAll.mockResolvedValue(result);

            const res = await service.findAll(2, 10);

            expect(productRepo.findAll).toHaveBeenCalledWith(2, 10);
            expect(res).toBe(result);
        });
    });

    // =========================================================================
    // findAllCursor
    // =========================================================================
    describe('findAllCursor', () => {
        it('returns first page when no cursor is given', async () => {
            const products = [makeProduct(), makeProduct({ id: 'prod-2', createdAt: new Date('2026-01-02') })];
            productRepo.findAllCursor.mockResolvedValue(products as never);
            categoryService.getDescendantIds.mockResolvedValue([]);

            const query: ListProductsDto = { limit: 20 };
            const result = await service.findAllCursor(query);

            expect(productRepo.findAllCursor).toHaveBeenCalledWith(null, 20, { categoryIds: undefined });
            expect(result.items).toHaveLength(2);
            expect(result.hasMore).toBe(false);
            expect(result.nextCursor).toBeNull();
        });

        it('returns nextCursor when hasMore (limit+1 rows returned)', async () => {
            const limit = 2;
            // 3 rows returned → hasMore=true
            const rows = [
                makeProduct({ id: 'p1', createdAt: new Date('2026-01-03') }),
                makeProduct({ id: 'p2', createdAt: new Date('2026-01-02') }),
                makeProduct({ id: 'p3', createdAt: new Date('2026-01-01') }),
            ];
            productRepo.findAllCursor.mockResolvedValue(rows as never);

            const query: ListProductsDto = { limit };
            const result = await service.findAllCursor(query);

            expect(result.hasMore).toBe(true);
            expect(result.items).toHaveLength(2);
            expect(result.nextCursor).not.toBeNull();
        });

        it('throws BadRequest on invalid cursor string', async () => {
            const query: ListProductsDto = { cursor: 'not-valid-base64' };

            await expect(service.findAllCursor(query)).rejects.toThrow(BadRequestException);
        });

        it('decodes valid cursor and passes to repository', async () => {
            const cursorPayload = { id: 'prod-uuid-1', createdAt: new Date('2026-01-01T00:00:00Z') };
            const encoded = encodeCursor(cursorPayload);
            productRepo.findAllCursor.mockResolvedValue([] as never);

            const query: ListProductsDto = { cursor: encoded, limit: 10 };
            await service.findAllCursor(query);

            expect(productRepo.findAllCursor).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'prod-uuid-1' }),
                10,
                expect.anything(),
            );
        });

        it('clamps limit to 100 max', async () => {
            productRepo.findAllCursor.mockResolvedValue([] as never);

            await service.findAllCursor({ limit: 999 });

            expect(productRepo.findAllCursor).toHaveBeenCalledWith(null, 100, expect.anything());
        });

        it('clamps limit to 1 min', async () => {
            productRepo.findAllCursor.mockResolvedValue([] as never);

            await service.findAllCursor({ limit: 0 });

            expect(productRepo.findAllCursor).toHaveBeenCalledWith(null, 1, expect.anything());
        });

        it('expands category filter to descendants', async () => {
            categoryService.getDescendantIds.mockResolvedValue(['child-1', 'child-2']);
            productRepo.findAllCursor.mockResolvedValue([] as never);

            await service.findAllCursor({ categoryId: 'root-cat' });

            expect(categoryService.getDescendantIds).toHaveBeenCalledWith('root-cat');
            expect(productRepo.findAllCursor).toHaveBeenCalledWith(null, 20, {
                categoryIds: ['root-cat', 'child-1', 'child-2'],
            });
        });

        it('uses default limit of 20 when not specified', async () => {
            productRepo.findAllCursor.mockResolvedValue([] as never);

            await service.findAllCursor({});

            expect(productRepo.findAllCursor).toHaveBeenCalledWith(null, 20, { categoryIds: undefined });
        });
    });

    // =========================================================================
    // searchSkus
    // =========================================================================
    describe('searchSkus', () => {
        it('delegates to repository with trimmed query', async () => {
            productRepo.searchSkus.mockResolvedValue([] as never);

            await service.searchSkus('  shirt  ', 10);

            expect(productRepo.searchSkus).toHaveBeenCalledWith('shirt', 10);
        });

        it('passes undefined to repository when query is empty/whitespace', async () => {
            productRepo.searchSkus.mockResolvedValue([] as never);

            await service.searchSkus('   ', 10);

            expect(productRepo.searchSkus).toHaveBeenCalledWith(undefined, 10);
        });

        it('passes undefined to repository when query is undefined', async () => {
            productRepo.searchSkus.mockResolvedValue([] as never);

            await service.searchSkus(undefined, 10);

            expect(productRepo.searchSkus).toHaveBeenCalledWith(undefined, 10);
        });

        it('clamps limit to 50 max', async () => {
            productRepo.searchSkus.mockResolvedValue([] as never);

            await service.searchSkus('test', 999);

            expect(productRepo.searchSkus).toHaveBeenCalledWith('test', 50);
        });

        it('clamps limit to 1 min', async () => {
            productRepo.searchSkus.mockResolvedValue([] as never);

            await service.searchSkus('test', 0);

            expect(productRepo.searchSkus).toHaveBeenCalledWith('test', 1);
        });
    });

    // =========================================================================
    // findOne (public view)
    // =========================================================================
    describe('findOne', () => {
        it('returns product when found', async () => {
            const product = makeProduct();
            productRepo.findOnePublic.mockResolvedValue(product as never);

            const result = await service.findOne('prod-uuid-1');

            expect(productRepo.findOnePublic).toHaveBeenCalledWith('prod-uuid-1');
            expect(result).toBe(product);
        });

        it('throws NotFoundException when product not found', async () => {
            productRepo.findOnePublic.mockResolvedValue(null);

            await expect(service.findOne('ghost-id')).rejects.toThrow(NotFoundException);
        });
    });

    // =========================================================================
    // findAttributesAndSkus
    // =========================================================================
    describe('findAttributesAndSkus', () => {
        it('delegates directly to repository', async () => {
            const payload = { id: 'prod-1', attributes: [], skus: [] };
            productRepo.findAttributesAndSkus.mockResolvedValue(payload);

            const result = await service.findAttributesAndSkus('prod-1');

            expect(productRepo.findAttributesAndSkus).toHaveBeenCalledWith('prod-1');
            expect(result).toBe(payload);
        });
    });

    // =========================================================================
    // update
    // =========================================================================
    describe('update', () => {
        it('updates product and emits product.updated event', async () => {
            const product = makeProduct();
            const updated = { ...product, name: 'New Name' };
            productRepo.findOne.mockResolvedValue(product as never);
            wireTransaction();
            productRepo.updateInTx.mockResolvedValue(updated as never);

            const dto: UpdateProductDto = { name: 'New Name' };
            const result = await service.update('prod-uuid-1', dto);

            expect(productRepo.findOne).toHaveBeenCalledWith('prod-uuid-1');
            expect(productRepo.updateInTx).toHaveBeenCalled();
            expect(productRepo.updateInTx.mock.calls[0].slice(1)).toEqual(['prod-uuid-1', dto]);
            expect(outbox.writeEvent).toHaveBeenCalled();
            expect(outbox.writeEvent.mock.calls[0][1]).toMatchObject({
                eventType: 'product.updated',
                aggregateId: 'prod-uuid-1',
            });
            expect(result).toBe(updated);
        });

        it('throws NotFoundException when product not found', async () => {
            productRepo.findOne.mockResolvedValue(null);

            await expect(service.update('ghost-id', { name: 'X' })).rejects.toThrow(NotFoundException);
        });
    });

    // =========================================================================
    // softDelete
    // =========================================================================
    describe('softDelete', () => {
        it('soft-deletes product and emits product.deleted event', async () => {
            const product = makeProduct();
            const deleted = { ...product, deleted: 1 };
            productRepo.findOne.mockResolvedValue(product as never);
            wireTransaction();
            productRepo.softDeleteInTx.mockResolvedValue(deleted as never);

            const result = await service.softDelete('prod-uuid-1');

            expect(productRepo.findOne).toHaveBeenCalledWith('prod-uuid-1');
            expect(productRepo.softDeleteInTx).toHaveBeenCalled();
            expect(productRepo.softDeleteInTx.mock.calls[0][1]).toBe('prod-uuid-1');
            expect(outbox.writeEvent).toHaveBeenCalled();
            expect(outbox.writeEvent.mock.calls[0][1]).toMatchObject({
                eventType: 'product.deleted',
                aggregateId: 'prod-uuid-1',
            });
            expect(result).toBe(deleted);
        });

        it('throws NotFoundException when product not found', async () => {
            productRepo.findOne.mockResolvedValue(null);

            await expect(service.softDelete('ghost-id')).rejects.toThrow(NotFoundException);
        });
    });

    // =========================================================================
    // restore
    // =========================================================================
    describe('restore', () => {
        it('restores a soft-deleted product', async () => {
            const product = makeProduct({ deleted: 1 });
            const restored = makeProduct({ deleted: 0 });
            productRepo.findOne.mockResolvedValue(product as never);
            productRepo.restore.mockResolvedValue(restored as never);

            const result = await service.restore('prod-uuid-1');

            expect(productRepo.findOne).toHaveBeenCalledWith('prod-uuid-1', { includeDeleted: true });
            expect(productRepo.restore).toHaveBeenCalledWith('prod-uuid-1');
            expect(result).toBe(restored);
        });

        it('throws NotFoundException when product does not exist (even among deleted)', async () => {
            productRepo.findOne.mockResolvedValue(null);

            await expect(service.restore('ghost-id')).rejects.toThrow(NotFoundException);
        });
    });

    // =========================================================================
    // updateSku
    // =========================================================================
    describe('updateSku', () => {
        it('updates SKU when found', async () => {
            const sku = { id: 'sku-1', productId: 'prod-1', price: 1000 };
            const updatedSku = { ...sku, price: 1500 };
            productRepo.findSkuByIdAndProduct.mockResolvedValue(sku as never);
            productRepo.updateSku.mockResolvedValue(updatedSku as never);

            const dto: UpdateSkuDto = { price: 1500 };
            const result = await service.updateSku('prod-1', 'sku-1', dto);

            expect(productRepo.findSkuByIdAndProduct).toHaveBeenCalledWith('sku-1', 'prod-1');
            expect(productRepo.updateSku).toHaveBeenCalledWith('sku-1', dto);
            expect(result).toBe(updatedSku);
        });

        it('throws NotFoundException when SKU not found or belongs to different product', async () => {
            productRepo.findSkuByIdAndProduct.mockResolvedValue(null);

            await expect(service.updateSku('prod-1', 'sku-ghost', {})).rejects.toThrow(NotFoundException);
        });
    });

    // =========================================================================
    // addAttribute
    // =========================================================================
    describe('addAttribute', () => {
        it('adds attribute when product exists', async () => {
            const product = makeProduct();
            const attr = { id: 'attr-1', name: 'Size', values: [] };
            productRepo.findOne.mockResolvedValue(product as never);
            productRepo.addAttribute.mockResolvedValue(attr as never);

            const dto = { name: 'Size', values: ['S', 'M', 'L'] };
            const result = await service.addAttribute('prod-uuid-1', dto);

            expect(productRepo.findOne).toHaveBeenCalledWith('prod-uuid-1');
            expect(productRepo.addAttribute).toHaveBeenCalledWith('prod-uuid-1', dto);
            expect(result).toBe(attr);
        });

        it('throws NotFoundException when product not found', async () => {
            productRepo.findOne.mockResolvedValue(null);

            await expect(service.addAttribute('ghost-id', { name: 'Color', values: ['Red'] })).rejects.toThrow(
                NotFoundException,
            );
        });
    });

    // =========================================================================
    // addSku
    // =========================================================================
    describe('addSku', () => {
        it('adds SKU when attributes match product schema', async () => {
            const product = makeProduct({
                attributes: [
                    { name: 'Màu sắc', values: [] },
                    { name: 'Dung lượng', values: [] },
                ],
            });
            const newSku = { id: 'sku-new', sku: 'GOOD-SKU' };
            productRepo.findOne.mockResolvedValue(product as never);
            productRepo.addSku.mockResolvedValue(newSku as never);

            const dto = {
                sku: 'GOOD-SKU',
                price: 2000,
                originalPrice: 2200,
                attributes: { 'Màu sắc': 'Xanh', 'Dung lượng': '256GB' },
                stock: 20,
            };
            const result = await service.addSku('prod-uuid-1', dto);

            expect(productRepo.addSku).toHaveBeenCalledWith('prod-uuid-1', dto);
            expect(result).toBe(newSku);
        });

        it('throws BadRequest when new SKU attributes do not match product schema', async () => {
            const product = makeProduct({
                attributes: [
                    { name: 'Màu sắc', values: [] },
                    { name: 'Dung lượng', values: [] },
                ],
            });
            productRepo.findOne.mockResolvedValue(product as never);

            const dto = {
                sku: 'BAD-SKU',
                price: 2000,
                originalPrice: 2200,
                attributes: { 'Màu sắc': 'Xanh' }, // missing 'Dung lượng'
                stock: 20,
            };

            await expect(service.addSku('prod-uuid-1', dto)).rejects.toThrow(BadRequestException);
        });

        it('throws BadRequest when new SKU has extra attributes not in product schema', async () => {
            const product = makeProduct({
                attributes: [{ name: 'Màu sắc', values: [] }],
            });
            productRepo.findOne.mockResolvedValue(product as never);

            const dto = {
                sku: 'EXTRA-SKU',
                price: 1000,
                originalPrice: 1200,
                attributes: { 'Màu sắc': 'Đỏ', 'Dung lượng': '128GB' }, // extra key
                stock: 5,
            };

            await expect(service.addSku('prod-uuid-1', dto)).rejects.toThrow(BadRequestException);
        });

        it('throws NotFoundException when product not found', async () => {
            productRepo.findOne.mockResolvedValue(null);

            await expect(
                service.addSku('ghost-id', {
                    sku: 'X',
                    price: 100,
                    originalPrice: 120,
                    attributes: {},
                    stock: 1,
                }),
            ).rejects.toThrow(NotFoundException);
        });

        it('adds SKU when product has no declared attributes (empty schema)', async () => {
            const product = makeProduct({ attributes: [] });
            const newSku = { id: 'sku-bare', sku: 'BARE' };
            productRepo.findOne.mockResolvedValue(product as never);
            productRepo.addSku.mockResolvedValue(newSku as never);

            const dto = { sku: 'BARE', price: 100, originalPrice: 120, attributes: {}, stock: 1 };

            await expect(service.addSku('prod-uuid-1', dto)).resolves.toBe(newSku);
        });
    });
});
