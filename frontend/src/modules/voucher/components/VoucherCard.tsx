'use client';

import { cn } from '@/lib/utils';
import type { Voucher } from '../types/voucher.types';

interface Props {
    voucher: Voucher;
    onClaim?: (code: string) => void;
    isClaimed?: boolean;
    isUsed?: boolean;
    isExpired?: boolean;
}

function formatVnd(amount: string): string {
    return new Intl.NumberFormat('vi-VN').format(Number(amount)) + '₫';
}

function formatDate(iso: string): string {
    return new Intl.DateTimeFormat('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    }).format(new Date(iso));
}

function getKindLabel(v: Voucher): string {
    if (v.kind === 'SHIPPING') return 'Freeship';
    return v.shopId ? 'Cửa hàng' : 'Platform';
}

function getDiscountText(v: Voucher): string {
    if (v.type === 'PERCENTAGE') {
        const max = v.maxDiscount ? ` · trần ${formatVnd(v.maxDiscount)}` : '';
        return `−${v.discountValue}%${max}`;
    }
    return `−${formatVnd(v.discountValue)}`;
}

/** Editorial voucher card — ticket-like with serrated notch on left. */
export function VoucherCard({ voucher: v, onClaim, isClaimed, isUsed, isExpired }: Props) {
    const minOrder = v.minOrderValue
        ? `Đơn tối thiểu ${formatVnd(v.minOrderValue)}`
        : 'Không giới hạn đơn';
    const disabled = Boolean(isUsed || isExpired);
    const isShipping = v.kind === 'SHIPPING';

    return (
        <div
            className={cn(
                'group relative flex border bg-card transition-colors',
                disabled
                    ? 'border-haze bg-bone opacity-60'
                    : isShipping
                      ? 'border-moss/40 hover:border-moss'
                      : 'border-ember/40 hover:border-ember',
            )}
        >
            {/* Left ticket stub */}
            <div
                className={cn(
                    'relative flex flex-col items-start justify-between px-5 py-4 min-w-[120px] border-r border-dashed',
                    isShipping
                        ? 'bg-moss/[0.06] border-moss/40'
                        : 'bg-ember-soft/30 border-ember/40',
                )}
            >
                {/* Ticket notch top & bottom */}
                <span className="absolute -left-2 top-1/2 -translate-y-1/2 inline-block h-4 w-4 rounded-full bg-bone" />
                <p className="eyebrow text-ash">{getKindLabel(v)}</p>
                <p
                    className={cn(
                        'font-display tabular text-2xl tracking-tight',
                        isShipping ? 'text-moss' : 'text-ember',
                    )}
                >
                    {getDiscountText(v)}
                </p>
            </div>

            <div className="flex-1 px-5 py-4 min-w-0 flex flex-col justify-between">
                <div className="space-y-1">
                    <p className="font-mono tabular text-xs text-ash truncate">{v.code}</p>
                    <p className="text-sm text-ink">{minOrder}</p>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-ash">
                        HSD: <span className="tabular text-ink/80">{formatDate(v.campaignEndDate)}</span>
                    </p>
                    <div>
                        {onClaim && !isClaimed && (
                            <button
                                type="button"
                                onClick={() => onClaim(v.code)}
                                disabled={disabled}
                                className="inline-flex items-center gap-1 border border-ink px-3 py-1.5 text-[11px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-40"
                            >
                                Lưu
                            </button>
                        )}
                        {isClaimed && !isUsed && !isExpired && (
                            <span className="text-[10px] uppercase tracking-[0.15em] text-moss">
                                Đã lưu
                            </span>
                        )}
                        {isUsed && (
                            <span className="text-[10px] uppercase tracking-[0.15em] text-ash">
                                Đã dùng
                            </span>
                        )}
                        {isExpired && (
                            <span className="text-[10px] uppercase tracking-[0.15em] text-rust">
                                Hết hạn
                            </span>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
