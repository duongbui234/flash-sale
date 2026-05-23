import { z } from 'zod';

// ============================================================================
// Zod schema cho form tạo voucher seller + admin.
// Đồng bộ với BE DTO (create-seller-voucher.dto.ts / create-admin-voucher.dto.ts):
// - discountValue/minOrderValue/maxDiscount → BE @IsNumberString, FE giữ string để giữ precision Decimal.
// - usageLimit/perUserLimit → z.coerce.number() vì <input type="number"> trả string.
// - startDate/endDate → datetime-local string, submit phải convert .toISOString().
// ============================================================================

const POSITIVE_DECIMAL_RE = /^\d+(\.\d+)?$/;

export const sellerVoucherSchema = z
    .object({
        campaignName: z
            .string()
            .max(120, 'Tên chiến dịch tối đa 120 ký tự')
            .optional()
            .or(z.literal('').transform(() => undefined)),
        code: z
            .string()
            .min(3, 'Mã ≥ 3 ký tự')
            .max(64, 'Mã tối đa 64 ký tự')
            .regex(/^[A-Z0-9_-]+$/i, 'Mã chỉ chứa chữ/số/_/-'),
        type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
        discountValue: z
            .string()
            .min(1, 'Nhập giá trị giảm')
            .regex(POSITIVE_DECIMAL_RE, 'Phải là số dương'),
        minOrderValue: z
            .string()
            .regex(POSITIVE_DECIMAL_RE, 'Phải là số dương')
            .optional()
            .or(z.literal('').transform(() => undefined)),
        maxDiscount: z
            .string()
            .regex(POSITIVE_DECIMAL_RE, 'Phải là số dương')
            .optional()
            .or(z.literal('').transform(() => undefined)),
        usageLimit: z.coerce.number().int().min(0).max(1_000_000),
        perUserLimit: z.coerce.number().int().min(0).max(100),
        startDate: z.string().min(1, 'Vui lòng nhập thời gian bắt đầu'),
        endDate: z.string().min(1, 'Vui lòng nhập thời gian kết thúc'),
    })
    .refine((d) => new Date(d.startDate).getTime() < new Date(d.endDate).getTime(), {
        path: ['endDate'],
        message: 'endDate phải sau startDate',
    })
    .refine(
        (d) =>
            d.type !== 'PERCENTAGE' ||
            (Number(d.discountValue) > 0 && Number(d.discountValue) <= 100),
        { path: ['discountValue'], message: 'PERCENTAGE phải 0 < x ≤ 100' },
    );

export type SellerVoucherFormInput = z.input<typeof sellerVoucherSchema>;
export type SellerVoucherFormValues = z.output<typeof sellerVoucherSchema>;

// Admin chỉ thêm 1 field `kind` → extend tránh duplicate refine logic.
export const adminVoucherSchema = z
    .object({
        kind: z.enum(['DISCOUNT', 'SHIPPING']),
        campaignName: z
            .string()
            .max(120, 'Tên chiến dịch tối đa 120 ký tự')
            .optional()
            .or(z.literal('').transform(() => undefined)),
        code: z
            .string()
            .min(3, 'Mã ≥ 3 ký tự')
            .max(64, 'Mã tối đa 64 ký tự')
            .regex(/^[A-Z0-9_-]+$/i, 'Mã chỉ chứa chữ/số/_/-'),
        type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
        discountValue: z
            .string()
            .min(1, 'Nhập giá trị giảm')
            .regex(POSITIVE_DECIMAL_RE, 'Phải là số dương'),
        minOrderValue: z
            .string()
            .regex(POSITIVE_DECIMAL_RE, 'Phải là số dương')
            .optional()
            .or(z.literal('').transform(() => undefined)),
        maxDiscount: z
            .string()
            .regex(POSITIVE_DECIMAL_RE, 'Phải là số dương')
            .optional()
            .or(z.literal('').transform(() => undefined)),
        usageLimit: z.coerce.number().int().min(0).max(10_000_000),
        perUserLimit: z.coerce.number().int().min(0).max(100),
        startDate: z.string().min(1, 'Vui lòng nhập thời gian bắt đầu'),
        endDate: z.string().min(1, 'Vui lòng nhập thời gian kết thúc'),
    })
    .refine((d) => new Date(d.startDate).getTime() < new Date(d.endDate).getTime(), {
        path: ['endDate'],
        message: 'endDate phải sau startDate',
    })
    .refine(
        (d) =>
            d.type !== 'PERCENTAGE' ||
            (Number(d.discountValue) > 0 && Number(d.discountValue) <= 100),
        { path: ['discountValue'], message: 'PERCENTAGE phải 0 < x ≤ 100' },
    );

export type AdminVoucherFormInput = z.input<typeof adminVoucherSchema>;
export type AdminVoucherFormValues = z.output<typeof adminVoucherSchema>;
