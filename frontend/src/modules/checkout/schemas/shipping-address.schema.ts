import { z } from 'zod';

export const ShippingAddressSchema = z.object({
    recipientName: z.string().min(2, 'Tên người nhận tối thiểu 2 ký tự').max(100, 'Tên người nhận tối đa 100 ký tự'),
    recipientPhone: z.string().regex(/^0\d{9}$/, 'Số điện thoại VN hợp lệ (10 số bắt đầu bằng 0)'),
    provinceCode: z.string().min(1, 'Vui lòng chọn tỉnh/thành'),
    districtCode: z.string().optional(), // Cấp huyện — backward compat (bỏ từ 7/2025)
    wardCode: z.string().min(1, 'Vui lòng chọn phường/xã'),
    addressLine: z.string().min(5, 'Địa chỉ tối thiểu 5 ký tự').max(255, 'Địa chỉ tối đa 255 ký tự'),
    note: z.string().max(500).optional(),
});

export const CheckoutSchema = z.object({
    shippingAddress: ShippingAddressSchema,
    couponCode: z.string().max(50).optional(),
    couponCodes: z.array(z.string().max(50)).max(10).optional(),
});

export type ShippingAddressInput = z.infer<typeof ShippingAddressSchema>;
export type CheckoutInput = z.infer<typeof CheckoutSchema>;
