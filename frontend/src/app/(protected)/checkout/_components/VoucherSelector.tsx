'use client';

import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useMyVouchersQuery, usePreviewDiscount, VoucherCard } from '@/modules/voucher';
import { cn } from '@/lib/utils';

interface Props {
    selectedCodes: string[];
    onChange: (codes: string[]) => void;
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setDebounced(value), delayMs);
        return () => clearTimeout(t);
    }, [value, delayMs]);
    return debounced;
}

export function VoucherSelector({ selectedCodes, onChange }: Props) {
    const [showWallet, setShowWallet] = useState(false);
    const [manualCode, setManualCode] = useState('');
    const debouncedCodes = useDebouncedValue(selectedCodes, 300);
    const { data: preview } = usePreviewDiscount(debouncedCodes, selectedCodes.length > 0);
    const { data: myVouchers } = useMyVouchersQuery('usable');

    const toggleCode = (code: string) => {
        if (selectedCodes.includes(code)) {
            onChange(selectedCodes.filter((c) => c !== code));
        } else {
            onChange([...selectedCodes, code]);
        }
    };

    const addManual = () => {
        const c = manualCode.trim().toUpperCase();
        if (c && !selectedCodes.includes(c)) {
            onChange([...selectedCodes, c]);
            setManualCode('');
        }
    };

    const walletItems = myVouchers?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="space-y-5">
            {/* Manual entry */}
            <div className="flex gap-2">
                <Input
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="Nhập mã giảm giá"
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            addManual();
                        }
                    }}
                />
                <button
                    type="button"
                    onClick={addManual}
                    className="inline-flex items-center gap-1.5 border border-ink px-4 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                >
                    <Plus className="h-4 w-4" />
                    Áp
                </button>
            </div>

            {/* Selected chips */}
            {selectedCodes.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {selectedCodes.map((c) => (
                        <li
                            key={c}
                            className="inline-flex items-center gap-2 border border-ink bg-ink/[0.04] px-3 py-1.5 text-sm"
                        >
                            <span className="font-mono tabular text-ink">{c}</span>
                            <button
                                type="button"
                                onClick={() => toggleCode(c)}
                                className="text-ash hover:text-rust"
                                aria-label={`Xoá ${c}`}
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {/* Wallet picker */}
            <button
                type="button"
                onClick={() => setShowWallet((v) => !v)}
                className="text-sm text-ink underline underline-offset-4 hover:text-ember"
            >
                {showWallet ? 'Đóng ví voucher' : 'Hoặc chọn từ ví voucher của bạn'}
            </button>

            {showWallet && (
                <div className="border border-haze bg-bone p-4">
                    {walletItems.length === 0 ? (
                        <p className="text-sm text-ash">Ví voucher của bạn đang trống.</p>
                    ) : (
                        <div className="grid gap-3 max-h-[440px] overflow-auto pr-1 sm:grid-cols-2">
                            {walletItems.map((w) => {
                                const isSelected = selectedCodes.includes(w.coupon.code);
                                return (
                                    <button
                                        key={w.id}
                                        type="button"
                                        onClick={() => toggleCode(w.coupon.code)}
                                        className={cn(
                                            'text-left transition-all outline-offset-2',
                                            isSelected ? 'outline outline-2 outline-ink' : '',
                                        )}
                                    >
                                        <VoucherCard voucher={w.coupon} isClaimed />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {preview && (
                <div className="space-y-2 border-t border-haze pt-4 text-sm">
                    {Number(preview.totalDiscount) > 0 && (
                        <p className="text-moss font-medium">
                            Giảm: −{Number(preview.totalDiscount).toLocaleString('vi-VN')}₫
                        </p>
                    )}
                    {preview.warnings.length > 0 && (
                        <ul className="list-['—_'] pl-5 text-amber-glow">
                            {preview.warnings.map((w, i) => (
                                <li key={i}>{w}</li>
                            ))}
                        </ul>
                    )}
                    {preview.blocking.length > 0 && (
                        <ul className="list-['—_'] pl-5 text-rust">
                            {preview.blocking.map((b, i) => (
                                <li key={i}>{b}</li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}
