'use client';

import { Check, FlaskConical, CreditCard, Wallet } from 'lucide-react';
import { usePaymentProviders } from '@/modules/payment/hooks/usePaymentProviders';
import type { PaymentProviderName } from '@/modules/payment/types/payment.types';
import { cn } from '@/lib/utils';

export type PaymentMethod = PaymentProviderName;

interface PaymentMethodPickerProps {
    value: PaymentMethod;
    onChange: (value: PaymentMethod) => void;
}

const PROVIDER_META: Record<
    PaymentMethod,
    { desc: string; Icon: typeof CreditCard }
> = {
    VNPAY: { desc: 'ATM nội địa · Visa/Master · QR', Icon: CreditCard },
    MOMO: { desc: 'Ví MoMo · QR · Link app', Icon: Wallet },
    MOCK: { desc: 'Auto-confirm sau 3 giây (test)', Icon: FlaskConical },
};

export function PaymentMethodPicker({ value, onChange }: PaymentMethodPickerProps) {
    const { data: providers, isLoading, error } = usePaymentProviders();

    const list =
        error || !providers || providers.length === 0
            ? [{ name: 'VNPAY' as const, displayName: 'VNPay' }]
            : providers;

    if (isLoading) {
        return (
            <div className="grid gap-2">
                {Array.from({ length: 2 }).map((_, i) => (
                    <div key={i} className="h-16 animate-pulse border border-haze bg-haze-soft" />
                ))}
            </div>
        );
    }

    return (
        <div className="space-y-3">
            {list.map((p) => {
                const meta = PROVIDER_META[p.name];
                const Icon = meta?.Icon ?? CreditCard;
                const isSelected = value === p.name;
                const isMock = p.name === 'MOCK';
                return (
                    <button
                        type="button"
                        key={p.name}
                        onClick={() => onChange(p.name)}
                        className={cn(
                            'flex w-full items-center gap-4 border px-5 py-4 text-left transition-colors',
                            isSelected
                                ? 'border-ink bg-ink/[0.04]'
                                : 'border-haze bg-card hover:border-ink/50',
                            isMock && !isSelected && 'border-dashed',
                        )}
                    >
                        <Icon className="h-5 w-5 text-ash shrink-0" strokeWidth={1.5} />
                        <div className="flex-1 min-w-0">
                            <div className="text-base font-medium text-ink">
                                {p.displayName}
                            </div>
                            <p className="mt-0.5 text-xs text-ash">{meta?.desc}</p>
                        </div>
                        <div
                            className={cn(
                                'inline-flex h-5 w-5 items-center justify-center rounded-full border',
                                isSelected ? 'border-ink bg-ink text-bone' : 'border-haze',
                            )}
                        >
                            {isSelected && <Check className="h-3 w-3" strokeWidth={3} />}
                        </div>
                    </button>
                );
            })}
        </div>
    );
}
