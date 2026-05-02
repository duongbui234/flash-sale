'use client';

import { useFormContext } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ProvinceCombobox, WardCombobox } from '@/modules/locations';
import type { CheckoutInput } from '../schemas/shipping-address.schema';

export function ShippingAddressForm() {
    const {
        register,
        watch,
        setValue,
        formState: { errors },
    } = useFormContext<CheckoutInput>();

    const provinceCode = watch('shippingAddress.provinceCode');

    return (
        <div className="space-y-4">
            <div>
                <Label htmlFor="recipientName">Họ tên người nhận *</Label>
                <Input id="recipientName" placeholder="Nguyễn Văn A" {...register('shippingAddress.recipientName')} />
                {errors.shippingAddress?.recipientName && (
                    <p className="text-xs text-destructive mt-1">{errors.shippingAddress.recipientName.message}</p>
                )}
            </div>

            <div>
                <Label htmlFor="recipientPhone">Số điện thoại *</Label>
                <Input
                    id="recipientPhone"
                    type="tel"
                    inputMode="numeric"
                    placeholder="0901234567"
                    {...register('shippingAddress.recipientPhone')}
                />
                {errors.shippingAddress?.recipientPhone && (
                    <p className="text-xs text-destructive mt-1">{errors.shippingAddress.recipientPhone.message}</p>
                )}
            </div>

            <div>
                <Label>Tỉnh/Thành phố *</Label>
                <ProvinceCombobox
                    value={provinceCode || ''}
                    onChange={(code) => {
                        setValue('shippingAddress.provinceCode', code);
                        setValue('shippingAddress.wardCode', ''); // Reset ward khi đổi tỉnh
                    }}
                />
                {errors.shippingAddress?.provinceCode && (
                    <p className="text-xs text-destructive mt-1">{errors.shippingAddress.provinceCode.message}</p>
                )}
            </div>

            <div>
                <Label>Phường/Xã *</Label>
                <WardCombobox
                    provinceCode={provinceCode || ''}
                    value={watch('shippingAddress.wardCode') || ''}
                    onChange={(code) => setValue('shippingAddress.wardCode', code)}
                />
                {errors.shippingAddress?.wardCode && (
                    <p className="text-xs text-destructive mt-1">{errors.shippingAddress.wardCode.message}</p>
                )}
                <p className="text-xs text-muted-foreground mt-1">
                    Từ 7/2025, Việt Nam bỏ cấp huyện. Tìm trực tiếp theo tên phường/xã mới.
                </p>
            </div>

            <div>
                <Label htmlFor="addressLine">Số nhà + tên đường *</Label>
                <Input id="addressLine" placeholder="123 Lê Thánh Tông" {...register('shippingAddress.addressLine')} />
                {errors.shippingAddress?.addressLine && (
                    <p className="text-xs text-destructive mt-1">{errors.shippingAddress.addressLine.message}</p>
                )}
            </div>

            <div>
                <Label htmlFor="note">Ghi chú (tuỳ chọn)</Label>
                <Textarea
                    id="note"
                    placeholder="VD: Giao buổi tối, gọi trước 10 phút..."
                    rows={2}
                    {...register('shippingAddress.note')}
                />
            </div>
        </div>
    );
}
