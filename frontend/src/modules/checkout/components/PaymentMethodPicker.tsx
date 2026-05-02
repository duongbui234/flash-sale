'use client';

import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { usePaymentProviders } from '@/modules/payment/hooks/usePaymentProviders';
import type { PaymentProviderName } from '@/modules/payment/types/payment.types';

export type PaymentMethod = PaymentProviderName;

interface PaymentMethodPickerProps {
    value: PaymentMethod;
    onChange: (value: PaymentMethod) => void;
}

// Mô tả ngắn cho từng provider — hiển thị dưới tên
const PROVIDER_DESC: Record<PaymentMethod, string> = {
    VNPAY: 'ATM nội địa, Visa/Master, QR',
    MOMO: 'Ví MoMo, QR, link app',
    MOCK: 'Auto-confirm sau 3 giây, không có giao dịch thật',
};

export function PaymentMethodPicker({ value, onChange }: PaymentMethodPickerProps) {
    const { data: providers, isLoading, error } = usePaymentProviders();

    if (isLoading) {
        return <div className="text-sm text-muted-foreground">Đang tải phương thức thanh toán...</div>;
    }

    // Fallback: nếu API fail hoặc rỗng, vẫn cho phép chọn VNPAY (provider mặc định)
    if (error || !providers || providers.length === 0) {
        return (
            <RadioGroup value={value} onValueChange={(v) => onChange(v as PaymentMethod)}>
                <Card className="p-4 cursor-pointer" onClick={() => onChange('VNPAY')}>
                    <div className="flex items-center gap-3">
                        <RadioGroupItem value="VNPAY" id="vnpay" />
                        <Label htmlFor="vnpay" className="flex-1 cursor-pointer">
                            <div className="font-medium">VNPay</div>
                            <div className="text-xs text-muted-foreground">{PROVIDER_DESC.VNPAY}</div>
                        </Label>
                    </div>
                </Card>
            </RadioGroup>
        );
    }

    return (
        <RadioGroup value={value} onValueChange={(v) => onChange(v as PaymentMethod)}>
            {providers.map((p) => {
                const isMock = p.name === 'MOCK';
                return (
                    <Card
                        key={p.name}
                        className={`p-4 cursor-pointer ${isMock ? 'mt-2 border-dashed border-primary' : 'mt-2'}`}
                        onClick={() => onChange(p.name)}
                    >
                        <div className="flex items-center gap-3">
                            <RadioGroupItem value={p.name} id={p.name.toLowerCase()} />
                            <Label htmlFor={p.name.toLowerCase()} className="flex-1 cursor-pointer">
                                <div className="font-medium">
                                    {isMock && '🧪 '}
                                    {p.displayName}
                                </div>
                                <div className="text-xs text-muted-foreground">{PROVIDER_DESC[p.name]}</div>
                            </Label>
                        </div>
                    </Card>
                );
            })}
        </RadioGroup>
    );
}
