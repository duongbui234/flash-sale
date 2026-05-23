'use client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { Voucher } from '../types/voucher.types';

interface Props {
    voucher: Voucher;
    onClaim?: (code: string) => void;
    isClaimed?: boolean;
    isUsed?: boolean;
    isExpired?: boolean;
}

// Format VND chuẩn locale vi-VN (string từ Decimal → number rồi format).
function formatVnd(amount: string): string {
    return new Intl.NumberFormat('vi-VN').format(Number(amount)) + 'đ';
}

// Format date dd/MM/yyyy — dùng Intl thay vì date-fns (chưa có trong deps).
function formatDate(iso: string): string {
    return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(
        new Date(iso),
    );
}

function getKindLabel(v: Voucher): string {
    if (v.kind === 'SHIPPING') return 'Freeship';
    return v.shopId ? 'Shop' : 'Platform';
}

function getDiscountText(v: Voucher): string {
    if (v.type === 'PERCENTAGE') {
        const max = v.maxDiscount ? ` tối đa ${formatVnd(v.maxDiscount)}` : '';
        return `Giảm ${v.discountValue}%${max}`;
    }
    return `Giảm ${formatVnd(v.discountValue)}`;
}

/** Card hiển thị 1 voucher — dùng cho list public, shop list, ví, và checkout selector. */
export function VoucherCard({ voucher: v, onClaim, isClaimed, isUsed, isExpired }: Props) {
    const minOrder = v.minOrderValue ? `Đơn từ ${formatVnd(v.minOrderValue)}` : 'Không giới hạn đơn';
    const disabled = Boolean(isUsed || isExpired);

    return (
        <div
            className={cn(
                'rounded-lg border p-4 flex gap-4',
                disabled ? 'border-muted bg-muted/30 opacity-60' : 'border-primary/40 bg-card',
            )}
        >
            <div className="flex flex-col items-center justify-center min-w-[80px] border-r border-dashed pr-4">
                <span className="text-xs uppercase text-muted-foreground">{getKindLabel(v)}</span>
                <code className="font-mono text-sm font-bold">{v.code}</code>
            </div>
            <div className="flex-1 min-w-0">
                <p className="font-semibold">{getDiscountText(v)}</p>
                <p className="text-sm text-muted-foreground">{minOrder}</p>
                <p className="text-xs text-muted-foreground mt-1">HSD: {formatDate(v.campaignEndDate)}</p>
            </div>
            <div className="flex items-center">
                {onClaim && !isClaimed && (
                    <Button size="sm" onClick={() => onClaim(v.code)} disabled={disabled}>
                        Lưu
                    </Button>
                )}
                {isClaimed && !isUsed && !isExpired && <span className="text-xs text-green-600">Đã lưu</span>}
                {isUsed && <span className="text-xs text-muted-foreground">Đã dùng</span>}
                {isExpired && <span className="text-xs text-destructive">Hết hạn</span>}
            </div>
        </div>
    );
}
