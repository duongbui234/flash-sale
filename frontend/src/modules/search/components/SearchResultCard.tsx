import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { SearchResultItem } from '../types/search.types';

interface Props {
    item: SearchResultItem;
}

function hueFromId(id: string): number {
    let h = 0;
    for (let i = 0; i < id.length; i++) {
        h = (h * 31 + id.charCodeAt(i)) % 360;
    }
    return (h % 80) + 18;
}

/**
 * Editorial search result card. Mirrors the catalog ProductCard chassis
 * but accepts the SearchResultItem shape (with nameHighlight markup).
 */
export function SearchResultCard({ item }: Props) {
    const nameHTML = item.nameHighlight ?? item.name;
    const initial = item.name?.[0]?.toUpperCase() ?? '·';
    const hue = hueFromId(item.productId);

    return (
        <Link
            href={`/products/${item.slug}`}
            className={cn(
                'group lift relative isolate flex h-full flex-col overflow-hidden',
                'border border-haze bg-card text-card-foreground hover:border-ink/40',
                'rounded-md',
            )}
        >
            <div
                className="relative aspect-[4/5] overflow-hidden"
                style={{ backgroundColor: `oklch(0.94 0.04 ${hue})` }}
            >
                {item.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        src={item.thumbnailUrl}
                        alt={item.name}
                        className="absolute inset-0 h-full w-full object-cover"
                    />
                ) : (
                    <>
                        <div className="absolute inset-0 grain pointer-events-none opacity-40" />
                        <span
                            aria-hidden="true"
                            className="absolute inset-0 flex items-center justify-center font-display text-[8rem] text-ink/10 leading-none"
                            style={{ fontWeight: 300, letterSpacing: '-0.05em' }}
                        >
                            {initial}
                        </span>
                    </>
                )}
                {item.isFlashSale && (
                    <Badge
                        variant="emberSoft"
                        className="absolute left-3 top-3 rounded-sm px-2 py-0.5 text-[10px] tracking-[0.18em] uppercase font-medium"
                    >
                        Flash · Lửa
                    </Badge>
                )}
            </div>

            <div className="flex flex-1 flex-col gap-1.5 px-4 py-4">
                <h3
                    className="font-display text-[15px] leading-tight tracking-tight text-card-foreground line-clamp-2 min-h-[2.4em] [&_mark]:bg-amber-glow/40 [&_mark]:px-0.5 [&_mark]:text-inherit"
                    dangerouslySetInnerHTML={{ __html: nameHTML }}
                />

                <div className="mt-auto pt-2 flex items-baseline justify-between gap-2">
                    <p className={cn('tabular font-medium text-[15px]', item.isFlashSale ? 'text-ember' : 'text-card-foreground')}>
                        {item.minPrice.toLocaleString('vi-VN')}₫
                        {item.maxPrice > item.minPrice && (
                            <span className="text-xs text-ash ml-1">
                                – {item.maxPrice.toLocaleString('vi-VN')}₫
                            </span>
                        )}
                    </p>
                    {item.avgRating > 0 && (
                        <span className="text-[11px] text-muted-foreground tabular">
                            ★ {item.avgRating.toFixed(1)}
                            <span className="text-muted-foreground/60 ml-0.5">
                                ({item.reviewCount})
                            </span>
                        </span>
                    )}
                </div>
                {item.soldCount > 0 && (
                    <p className="text-[11px] text-ash">Đã bán {item.soldCount.toLocaleString('vi-VN')}</p>
                )}
            </div>
        </Link>
    );
}
