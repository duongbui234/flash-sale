import 'reflect-metadata';
import { describe, it, expect, jest } from '@jest/globals';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateProductDto, CreateSkuDto } from './create-product.dto';
import { UpdateSkuDto } from './update-sku.dto';

// sanitize-html kéo gói ESM (htmlparser2) mà ts-jest không biến đổi; ca nào ở đây cũng không cần làm sạch HTML.
jest.mock('sanitize-html', () => ({ __esModule: true, default: (s: string) => s }));

// Cùng tuỳ chọn với pipe toàn cục ở main.ts.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

async function messagesOf(metatype: new () => object, body: object): Promise<string[]> {
    try {
        await pipe.transform(body, { type: 'body', metatype });
    } catch (e) {
        expect(e).toBeInstanceOf(BadRequestException);
        expect((e as BadRequestException).getStatus()).toBe(400);
        return ((e as BadRequestException).getResponse() as { message: string[] }).message;
    }
    return [];
}

const sku = (over: Record<string, unknown> = {}) => ({
    sku: 'IP15-RED-128',
    price: 1000,
    originalPrice: 1200,
    attributes: { 'Màu sắc': 'Đỏ' },
    stock: 5,
    ...over,
});

const product = (skus: object[]) => ({
    name: 'iPhone 15',
    description: 'Mô tả',
    categoryId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    attributes: [{ name: 'Màu sắc', values: ['Đỏ'] }],
    skus,
});

describe('Giá SKU phải là số nguyên đồng (QĐ4b-16)', () => {
    describe('thêm SKU (CreateSkuDto)', () => {
        it('price 1000.5 ⇒ 400 "price must be an integer number"', async () => {
            expect(await messagesOf(CreateSkuDto, sku({ price: 1000.5 }))).toEqual(['price must be an integer number']);
        });

        it('originalPrice 0.1 ⇒ 400 "originalPrice must be an integer number"', async () => {
            expect(await messagesOf(CreateSkuDto, sku({ originalPrice: 0.1 }))).toEqual([
                'originalPrice must be an integer number',
            ]);
        });

        it('price 1000 ⇒ qua', async () => {
            expect(await messagesOf(CreateSkuDto, sku())).toEqual([]);
        });

        it('vẫn giữ @Min(0)', async () => {
            expect(await messagesOf(CreateSkuDto, sku({ price: -1 }))).toEqual(['price must not be less than 0']);
        });
    });

    describe('tạo sản phẩm (SKU con của CreateProductDto)', () => {
        it('price 1000.5 ⇒ 400 "skus.0.price must be an integer number"', async () => {
            expect(await messagesOf(CreateProductDto, product([sku({ price: 1000.5 })]))).toEqual([
                'skus.0.price must be an integer number',
            ]);
        });

        it('originalPrice 0.1 ⇒ 400', async () => {
            expect(await messagesOf(CreateProductDto, product([sku({ originalPrice: 0.1 })]))).toEqual([
                'skus.0.originalPrice must be an integer number',
            ]);
        });

        it('giá nguyên ⇒ qua', async () => {
            expect(await messagesOf(CreateProductDto, product([sku()]))).toEqual([]);
        });
    });

    describe('sửa SKU (UpdateSkuDto)', () => {
        it('price 1000.5 ⇒ 400 "price must be an integer number"', async () => {
            expect(await messagesOf(UpdateSkuDto, { price: 1000.5 })).toEqual(['price must be an integer number']);
        });

        it('originalPrice 0.1 ⇒ 400 "originalPrice must be an integer number"', async () => {
            expect(await messagesOf(UpdateSkuDto, { originalPrice: 0.1 })).toEqual([
                'originalPrice must be an integer number',
            ]);
        });

        it('price 1000 ⇒ qua; bỏ trống vẫn qua', async () => {
            expect(await messagesOf(UpdateSkuDto, { price: 1000, originalPrice: 1200 })).toEqual([]);
            expect(await messagesOf(UpdateSkuDto, {})).toEqual([]);
        });

        it('vẫn giữ @Min(0)', async () => {
            expect(await messagesOf(UpdateSkuDto, { originalPrice: -5 })).toEqual([
                'originalPrice must not be less than 0',
            ]);
        });
    });
});
