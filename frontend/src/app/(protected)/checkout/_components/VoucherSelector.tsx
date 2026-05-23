'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMyVouchersQuery, usePreviewDiscount, VoucherCard } from '@/modules/voucher';

interface Props {
    selectedCodes: string[];
    onChange: (codes: string[]) => void;
}

// Inline debounce — tránh dependency vào hook chưa tồn tại trong codebase.
function useDebouncedValue<T>(value: T, delayMs: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setDebounced(value), delayMs);
        return () => clearTimeout(t);
    }, [value, delayMs]);
    return debounced;
}

export function VoucherSelector({ selectedCodes, onChange }: Props) {
    const [open, setOpen] = useState(false);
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
            setOpen(false);
        }
    };

    const walletItems = myVouchers?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="border rounded-lg p-4 space-y-3 bg-card">
            <div className="flex items-center justify-between">
                <h3 className="font-semibold text-sm">🎟️ Voucher</h3>
                <Button type="button" variant="outline" size="sm" onClick={() => setOpen((o) => !o)}>
                    {open ? 'Đóng' : 'Chọn voucher'}
                </Button>
            </div>

            {open && (
                <div className="space-y-3 border-t pt-3">
                    <div className="flex gap-2">
                        <Input
                            value={manualCode}
                            onChange={(e) => setManualCode(e.target.value)}
                            placeholder="Nhập mã thủ công"
                        />
                        <Button type="button" onClick={addManual}>
                            Thêm
                        </Button>
                    </div>

                    {walletItems.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Bạn chưa có voucher nào trong ví.</p>
                    ) : (
                        <div className="space-y-2 max-h-[50vh] overflow-auto">
                            {walletItems.map((w) => {
                                const isSelected = selectedCodes.includes(w.coupon.code);
                                return (
                                    <button
                                        key={w.id}
                                        type="button"
                                        onClick={() => toggleCode(w.coupon.code)}
                                        className={`w-full text-left rounded-lg transition-all ${
                                            isSelected ? 'ring-2 ring-primary' : ''
                                        }`}
                                    >
                                        <VoucherCard voucher={w.coupon} isClaimed />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {selectedCodes.length > 0 && (
                <div className="space-y-1">
                    {selectedCodes.map((c) => (
                        <div
                            key={c}
                            className="flex items-center justify-between text-sm bg-muted/40 px-2 py-1 rounded"
                        >
                            <code className="font-mono">{c}</code>
                            <button
                                type="button"
                                onClick={() => toggleCode(c)}
                                className="text-destructive text-xs hover:underline"
                            >
                                Xóa
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {preview && (
                <div className="text-sm space-y-1 border-t pt-2">
                    {Number(preview.totalDiscount) > 0 && (
                        <p className="text-green-600 font-medium">
                            Giảm: -{Number(preview.totalDiscount).toLocaleString('vi-VN')}đ
                        </p>
                    )}
                    {preview.warnings.length > 0 && (
                        <ul className="text-amber-600 list-disc pl-5">
                            {preview.warnings.map((w, i) => (
                                <li key={i}>{w}</li>
                            ))}
                        </ul>
                    )}
                    {preview.blocking.length > 0 && (
                        <ul className="text-destructive list-disc pl-5">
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
