'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useShipOrderMutation } from '../hooks/useShipOrderMutation';
import type { ShippingProvider } from '../types/order.types';

// Danh sách carrier hỗ trợ — khớp enum BE.
const PROVIDER_OPTIONS: Array<{ value: ShippingProvider; label: string }> = [
    { value: 'GHN', label: 'Giao Hàng Nhanh' },
    { value: 'GHTK', label: 'Giao Hàng Tiết Kiệm' },
    { value: 'VIETTEL_POST', label: 'Viettel Post' },
    { value: 'JT_EXPRESS', label: 'J&T Express' },
];

// Validate input client-side trước khi gọi API.
const schema = z.object({
    trackingNumber: z.string().trim().min(1, 'Vui lòng nhập mã vận đơn').max(50, 'Tối đa 50 ký tự'),
    provider: z.enum(['GHN', 'GHTK', 'VIETTEL_POST', 'JT_EXPRESS']),
    note: z.string().max(500, 'Tối đa 500 ký tự').optional(),
});

type FormValues = z.infer<typeof schema>;

interface Props {
    orderId: string;
    onSuccess?: () => void;
}

export function ShipOrderForm({ orderId, onSuccess }: Props) {
    const mutation = useShipOrderMutation(orderId);
    const {
        register,
        handleSubmit,
        formState: { errors },
        watch,
        setValue,
    } = useForm<FormValues>({
        resolver: zodResolver(schema),
        defaultValues: { provider: 'GHN' },
    });
    const selectedProvider = watch('provider');

    const onSubmit = (values: FormValues) => {
        mutation.mutate(values, { onSuccess: () => onSuccess?.() });
    };

    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
                <Label>Đơn vị vận chuyển</Label>
                <div className="grid grid-cols-2 gap-2 mt-1">
                    {PROVIDER_OPTIONS.map((opt) => (
                        <button
                            key={opt.value}
                            type="button"
                            onClick={() => setValue('provider', opt.value)}
                            className={`border rounded-lg p-3 text-sm transition-colors ${
                                selectedProvider === opt.value
                                    ? 'border-primary bg-primary/5'
                                    : 'border-gray-200 hover:border-gray-300'
                            }`}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
            </div>

            <div>
                <Label htmlFor="trackingNumber">Mã vận đơn</Label>
                <Input id="trackingNumber" {...register('trackingNumber')} placeholder="Nhập mã từ carrier" />
                {errors.trackingNumber && <p className="text-xs text-red-600 mt-1">{errors.trackingNumber.message}</p>}
            </div>

            <div>
                <Label htmlFor="note">Ghi chú (tuỳ chọn)</Label>
                <Textarea id="note" {...register('note')} rows={2} />
                {errors.note && <p className="text-xs text-red-600 mt-1">{errors.note.message}</p>}
            </div>

            <Button type="submit" disabled={mutation.isPending} className="w-full">
                {mutation.isPending ? 'Đang gửi...' : 'Bàn giao vận chuyển'}
            </Button>
        </form>
    );
}
