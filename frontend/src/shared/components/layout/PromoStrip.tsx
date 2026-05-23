import Link from 'next/link';
import { ArrowUpRight, Flame } from 'lucide-react';
import { Container } from './Container';

/**
 * Top promo strip — thin editorial announcement bar shown above the
 * storefront header. Doubles as a permanent CTA to the upcoming
 * flash-sale page; the marquee track is intentionally restrained so
 * it never out-shouts the catalog chassis.
 */
export function PromoStrip() {
    const items = [
        { label: 'PHIÊN 20:00', value: 'Lụa thủ công Hội An — 30 sản phẩm cuối' },
        { label: 'GIAO MIỄN PHÍ', value: 'cho đơn từ 350.000₫ trong nội thành' },
        { label: 'PHIÊN 22:00', value: 'Gốm Bát Tràng — sưu tập mùa' },
        { label: 'TRẢ HÀNG 7 NGÀY', value: 'cho mọi sản phẩm không vừa ý' },
    ];

    return (
        <div className="border-b border-haze/70 bg-ink text-bone">
            <Container size="xl" className="flex items-center gap-6 py-2 text-[11px] tracking-[0.18em] uppercase">
                <Link
                    href="/flash-sale"
                    className="hidden sm:inline-flex shrink-0 items-center gap-1.5 font-medium text-ember-soft hover:text-bone transition-colors"
                >
                    <Flame className="h-3 w-3" strokeWidth={2.4} />
                    Lửa lên 20:00 tối nay
                    <ArrowUpRight className="h-3 w-3" />
                </Link>
                <div className="relative flex-1 overflow-hidden">
                    <div className="marquee flex w-max gap-12">
                        {[...items, ...items].map((it, i) => (
                            <span key={i} className="flex items-baseline gap-2 whitespace-nowrap">
                                <span className="text-ember-soft">{it.label}</span>
                                <span className="text-bone/70 normal-case tracking-normal">
                                    {it.value}
                                </span>
                            </span>
                        ))}
                    </div>
                </div>
            </Container>
        </div>
    );
}
