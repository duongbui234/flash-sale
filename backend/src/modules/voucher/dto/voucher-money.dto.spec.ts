import 'reflect-metadata';
import { describe, it, expect, jest } from '@jest/globals';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateAdminVoucherDto } from './create-admin-voucher.dto';
import { CreateSellerVoucherDto } from './create-seller-voucher.dto';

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

const seller = (over: Record<string, unknown> = {}) => ({
    code: 'SHOP10',
    type: 'FIXED_AMOUNT',
    discountValue: '5000',
    minOrderValue: '100000',
    maxDiscount: '20000',
    usageLimit: 10,
    perUserLimit: 1,
    startDate: '2026-12-01T00:00:00.000Z',
    endDate: '2026-12-31T00:00:00.000Z',
    ...over,
});

const admin = (over: Record<string, unknown> = {}) => ({ ...seller(), kind: 'DISCOUNT', ...over });

describe.each([
    ['CreateAdminVoucherDto', CreateAdminVoucherDto, admin],
    ['CreateSellerVoucherDto', CreateSellerVoucherDto, seller],
] as const)('Tiền voucher phải là số nguyên đồng (QĐ4b-16) — %s', (_name, dto, body) => {
    it('maxDiscount "1000.5" ⇒ 400', async () => {
        expect(await messagesOf(dto, body({ maxDiscount: '1000.5' }))).toEqual([
            'maxDiscount must be an integer number string',
        ]);
    });

    it('minOrderValue "1000.5" ⇒ 400', async () => {
        expect(await messagesOf(dto, body({ minOrderValue: '1000.5' }))).toEqual([
            'minOrderValue must be an integer number string',
        ]);
    });

    it('minOrderValue "1e3" ⇒ 400', async () => {
        const msgs = await messagesOf(dto, body({ minOrderValue: '1e3' }));
        expect(msgs).toContain('minOrderValue must be an integer number string');
    });

    it('số nguyên ⇒ qua; bỏ trống minOrderValue/maxDiscount ⇒ qua', async () => {
        expect(await messagesOf(dto, body())).toEqual([]);
        expect(await messagesOf(dto, body({ minOrderValue: undefined, maxDiscount: undefined }))).toEqual([]);
    });

    it('discountValue số lẻ không bị DTO chặn (luật theo type nằm ở service)', async () => {
        expect(await messagesOf(dto, body({ type: 'PERCENTAGE', discountValue: '12.5' }))).toEqual([]);
    });
});
