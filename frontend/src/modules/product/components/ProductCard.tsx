'use client';

import { Star } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Product } from '../types/product.types';

function formatVND(amount: number | string): string {
    return new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(Number(amount));
}

function formatPriceRange(
    min: number | string | null | undefined,
    max: number | string | null | undefined,
): string {
    if (min == null || max == null) return 'Liên hệ';
    const n1 = Number(min);
    const n2 = Number(max);
    if (!isFinite(n1) || !isFinite(n2)) return 'Liên hệ';
    if (n1 === n2) return formatVND(n1);
    return `${formatVND(n1)} – ${formatVND(n2)}`;
}

// Deterministic warm pastel from product id — gives each card a unique
// hue while the catalog reads as one calm palette.
function hueFromId(id: string): number {
    let h = 0;
    for (let i = 0; i < id.length; i++) {
        h = (h * 31 + id.charCodeAt(i)) % 360;
    }
    // Bias toward warm earth tones (avoid cold blues/greens-of-mint clash).
    return (h % 80) + 18;
}

interface ProductCardProps {
    product: Product;
    /** When true (default), card uses editorial chassis. Pass false for ember showtime variants. */
    variant?: 'editorial' | 'showtime';
    className?: string;
}

export default function ProductCard({
    product,
    variant = 'editorial',
    className,
}: ProductCardProps) {
    const stock = product.totalStock ?? 0;
    const rating = product.avgRating != null ? Number(product.avgRating) : null;
    const isFlash = !!product.isFlashSale;
    const isShowtime = variant === 'showtime';

    const initial = product.name?.[0]?.toUpperCase() ?? '·';
    const hue = hueFromId(product.id);

    return (
        <article
            className={cn(
                'group lift relative isolate flex h-full flex-col overflow-hidden',
                'border bg-card text-card-foreground',
                isShowtime
                    ? 'border-ember/30 hover:border-ember'
                    : 'border-haze hover:border-ink/40',
                'rounded-md',
                className,
            )}
        >
            {/* Image plate */}
            <div
                className="relative aspect-[4/5] w-full overflow-hidden"
                style={{
                    backgroundColor: isShowtime
                        ? '#181818'
                        : `oklch(0.94 0.04 ${hue})`,
                }}
            >
                <div className="absolute inset-0 grain pointer-events-none opacity-40" />
                <span
                    aria-hidden="true"
                    className={cn(
                        'absolute inset-0 flex items-center justify-center font-display text-[8rem] leading-none',
                        isShowtime
                            ? 'text-ember/30'
                            : 'text-ink/8',
                    )}
                    style={{
                        fontWeight: 300,
                        letterSpacing: '-0.05em',
                    }}
                >
                    {initial}
                </span>

                {/* Top-left badge cluster */}
                <div className="absolute left-3 top-3 flex flex-col gap-1.5">
                    {isFlash && (
                        <Badge variant={isShowtime ? 'ember' : 'emberSoft'} className="rounded-sm px-2 py-0.5 text-[10px] tracking-[0.18em] uppercase font-medium">
                            Flash · Lửa
                        </Badge>
                    )}
                    {stock > 0 && stock < 10 && (
                        <Badge variant="outline" className="rounded-sm px-2 py-0.5 text-[10px] tracking-[0.18em] uppercase bg-card/90">
                            Còn {stock}
                        </Badge>
                    )}
                </div>

                {/* Hover overlay — subtle scrim and view label */}
                <div className="absolute inset-0 bg-ink/0 opacity-0 transition-opacity duration-300 group-hover:bg-ink/[0.06] group-hover:opacity-100 pointer-events-none" />
                <span className="absolute bottom-3 right-3 translate-y-1 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100 text-[11px] uppercase tracking-[0.2em] text-ink/80">
                    Xem &rarr;
                </span>
            </div>

            {/* Meta */}
            <div className="flex flex-1 flex-col gap-1.5 px-4 py-4">
                {product.shopName && (
                    <span className="eyebrow truncate" title={product.shopName}>
                        {product.shopName}
                    </span>
                )}
                <h3 className="font-display text-[15px] leading-tight tracking-tight text-card-foreground line-clamp-2 min-h-[2.4em]">
                    {product.name}
                </h3>

                <div className="mt-auto pt-2 flex items-baseline justify-between gap-2">
                    <p
                        className={cn(
                            'tabular font-medium',
                            isFlash ? 'text-ember' : 'text-card-foreground',
                            'text-[15px]',
                        )}
                    >
                        {isFlash && product.flashSalePrice
                            ? formatVND(product.flashSalePrice)
                            : formatPriceRange(product.minPrice, product.maxPrice)}
                    </p>
                    {rating != null && rating > 0 && (
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground tabular">
                            <Star className="h-3 w-3 fill-amber-glow text-amber-glow" strokeWidth={1.5} />
                            {rating.toFixed(1)}
                            <span className="text-muted-foreground/60">({product.reviewCount ?? 0})</span>
                        </span>
                    )}
                </div>
            </div>
        </article>
    );
}
