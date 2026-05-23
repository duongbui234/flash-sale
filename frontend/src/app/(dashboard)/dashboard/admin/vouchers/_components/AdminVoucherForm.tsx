'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    adminVoucherSchema,
    type AdminVoucherFormInput,
    type AdminVoucherFormValues,
} from '@/modules/voucher/schemas/create-voucher.schema';
import type { CreateAdminVoucherPayload } from '@/modules/voucher';

// ============================================================================
// AdminVoucherForm — form tạo voucher platform (admin).
// Khác seller form ở 2 điểm:
// - Thêm field `kind` (DISCOUNT / SHIPPING) — BE cần biết để gán shopId=null + áp dụng đúng loại discount.
// - usageLimit cho phép tới 10M (vs 1M ở seller).
// MVP: duplicate fields với SellerVoucherForm (chấp nhận theo plan option a).
// ============================================================================

interface Props {
    isSubmitting?: boolean;
    onSubmit: (payload: CreateAdminVoucherPayload) => Promise<void> | void;
}

const SELECT_CLASS =
    'h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

export function AdminVoucherForm({ onSubmit, isSubmitting }: Props) {
    const {
        register,
        handleSubmit,
        formState: { errors },
    } = useForm<AdminVoucherFormInput, undefined, AdminVoucherFormValues>({
        resolver: zodResolver(adminVoucherSchema),
        defaultValues: {
            kind: 'DISCOUNT',
            type: 'PERCENTAGE',
            usageLimit: 1000,
            perUserLimit: 1,
        },
    });

    return (
        <form
            onSubmit={handleSubmit(async (values) => {
                await onSubmit({
                    kind: values.kind,
                    campaignName: values.campaignName,
                    code: values.code.toUpperCase(),
                    type: values.type,
                    discountValue: values.discountValue,
                    minOrderValue: values.minOrderValue,
                    maxDiscount: values.maxDiscount,
                    usageLimit: values.usageLimit,
                    perUserLimit: values.perUserLimit,
                    startDate: new Date(values.startDate).toISOString(),
                    endDate: new Date(values.endDate).toISOString(),
                });
            })}
            className="space-y-4"
        >
            <div className="space-y-1.5">
                <Label htmlFor="kind">Loại voucher (platform)</Label>
                <select id="kind" {...register('kind')} className={SELECT_CLASS}>
                    <option value="DISCOUNT">DISCOUNT — Giảm giá đơn</option>
                    <option value="SHIPPING">SHIPPING — Freeship</option>
                </select>
                {errors.kind && <p className="text-xs text-red-600">{errors.kind.message}</p>}
            </div>

            <div className="space-y-1.5">
                <Label htmlFor="campaignName">Tên chiến dịch (tùy chọn)</Label>
                <Input
                    id="campaignName"
                    {...register('campaignName')}
                    placeholder="VD: Mega Sale 11.11"
                />
                {errors.campaignName && (
                    <p className="text-xs text-red-600">{errors.campaignName.message}</p>
                )}
            </div>

            <div className="space-y-1.5">
                <Label htmlFor="code">Mã voucher</Label>
                <Input
                    id="code"
                    {...register('code')}
                    placeholder="FREESHIP50K"
                    className="uppercase"
                />
                {errors.code && <p className="text-xs text-red-600">{errors.code.message}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                    <Label htmlFor="type">Loại giảm</Label>
                    <select id="type" {...register('type')} className={SELECT_CLASS}>
                        <option value="PERCENTAGE">Phần trăm (%)</option>
                        <option value="FIXED_AMOUNT">Số tiền cố định (VND)</option>
                    </select>
                    {errors.type && <p className="text-xs text-red-600">{errors.type.message}</p>}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="discountValue">Giá trị giảm</Label>
                    <Input
                        id="discountValue"
                        {...register('discountValue')}
                        placeholder="10 hoặc 50000"
                    />
                    {errors.discountValue && (
                        <p className="text-xs text-red-600">{errors.discountValue.message}</p>
                    )}
                </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                    <Label htmlFor="minOrderValue">Đơn tối thiểu (VND, tùy chọn)</Label>
                    <Input
                        id="minOrderValue"
                        {...register('minOrderValue')}
                        placeholder="VD: 200000"
                    />
                    {errors.minOrderValue && (
                        <p className="text-xs text-red-600">{errors.minOrderValue.message}</p>
                    )}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="maxDiscount">Giảm tối đa (VND, tùy chọn)</Label>
                    <Input id="maxDiscount" {...register('maxDiscount')} placeholder="VD: 50000" />
                    {errors.maxDiscount && (
                        <p className="text-xs text-red-600">{errors.maxDiscount.message}</p>
                    )}
                </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                    <Label htmlFor="usageLimit">Tổng lượt dùng</Label>
                    <Input id="usageLimit" type="number" min={0} {...register('usageLimit')} />
                    {errors.usageLimit && (
                        <p className="text-xs text-red-600">{errors.usageLimit.message}</p>
                    )}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="perUserLimit">Lượt/user (0 = không giới hạn)</Label>
                    <Input
                        id="perUserLimit"
                        type="number"
                        min={0}
                        max={100}
                        {...register('perUserLimit')}
                    />
                    {errors.perUserLimit && (
                        <p className="text-xs text-red-600">{errors.perUserLimit.message}</p>
                    )}
                </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                    <Label htmlFor="startDate">Bắt đầu</Label>
                    <Input id="startDate" type="datetime-local" {...register('startDate')} />
                    {errors.startDate && (
                        <p className="text-xs text-red-600">{errors.startDate.message}</p>
                    )}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="endDate">Kết thúc</Label>
                    <Input id="endDate" type="datetime-local" {...register('endDate')} />
                    {errors.endDate && (
                        <p className="text-xs text-red-600">{errors.endDate.message}</p>
                    )}
                </div>
            </div>

            <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Đang tạo...' : 'Tạo voucher'}
            </Button>
        </form>
    );
}
