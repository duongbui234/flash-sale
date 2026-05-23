'use client';

import { useFormContext } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ProvinceCombobox, WardCombobox } from '@/modules/locations';
import type { CheckoutInput } from '../schemas/shipping-address.schema';

function Field({
    label,
    children,
    error,
    hint,
    required,
}: {
    label: string;
    children: React.ReactNode;
    error?: string;
    hint?: string;
    required?: boolean;
}) {
    return (
        <div className="space-y-2">
            <label className="block eyebrow text-ash">
                {label}
                {required && <span className="ml-0.5 text-rust">*</span>}
            </label>
            {children}
            {error && <p className="text-xs text-rust">{error}</p>}
            {!error && hint && <p className="text-xs text-ash">{hint}</p>}
        </div>
    );
}

export function ShippingAddressForm() {
    const {
        register,
        watch,
        setValue,
        formState: { errors },
    } = useFormContext<CheckoutInput>();

    const provinceCode = watch('shippingAddress.provinceCode');

    return (
        <div className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
                <Field
                    label="Họ tên người nhận"
                    required
                    error={errors.shippingAddress?.recipientName?.message}
                >
                    <Input
                        placeholder="Nguyễn Văn A"
                        {...register('shippingAddress.recipientName')}
                    />
                </Field>

                <Field
                    label="Số điện thoại"
                    required
                    error={errors.shippingAddress?.recipientPhone?.message}
                >
                    <Input
                        type="tel"
                        inputMode="numeric"
                        placeholder="0901 234 567"
                        {...register('shippingAddress.recipientPhone')}
                    />
                </Field>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
                <Field
                    label="Tỉnh / Thành phố"
                    required
                    error={errors.shippingAddress?.provinceCode?.message}
                >
                    <ProvinceCombobox
                        value={provinceCode || ''}
                        onChange={(code) => {
                            setValue('shippingAddress.provinceCode', code);
                            setValue('shippingAddress.wardCode', '');
                        }}
                    />
                </Field>

                <Field
                    label="Phường / Xã"
                    required
                    error={errors.shippingAddress?.wardCode?.message}
                    hint="Từ 7/2025 không còn cấp huyện. Tìm thẳng theo tên phường/xã mới."
                >
                    <WardCombobox
                        provinceCode={provinceCode || ''}
                        value={watch('shippingAddress.wardCode') || ''}
                        onChange={(code) => setValue('shippingAddress.wardCode', code)}
                    />
                </Field>
            </div>

            <Field
                label="Số nhà + tên đường"
                required
                error={errors.shippingAddress?.addressLine?.message}
            >
                <Input
                    placeholder="123 Lê Thánh Tông"
                    {...register('shippingAddress.addressLine')}
                />
            </Field>

            <Field label="Ghi chú (tuỳ chọn)">
                <Textarea
                    placeholder="VD: Giao buổi tối, gọi trước 10 phút…"
                    rows={3}
                    {...register('shippingAddress.note')}
                />
            </Field>
        </div>
    );
}
