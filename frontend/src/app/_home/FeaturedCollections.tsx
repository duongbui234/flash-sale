import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';

interface Collection {
    title: string;
    eyebrow: string;
    desc: string;
    href: string;
    hue: number; // 0-360, used for warm earth pastel placeholders
    size: 'tall' | 'wide' | 'square';
}

const collections: Collection[] = [
    {
        title: 'Gốm Bát Tràng',
        eyebrow: 'Bộ sưu tập · Số 04',
        desc: 'Bộ gốm trắng-men-tro mới của xưởng Tô Nguyễn, ra mắt phiên 20:00.',
        href: '/categories/gom-bat-trang',
        hue: 36,
        size: 'tall',
    },
    {
        title: 'Lụa thủ công',
        eyebrow: 'Hội An · Limited 30',
        desc: 'Lụa nhuộm tự nhiên — khăn, áo, gối, bán theo lô nhỏ.',
        href: '/categories/lua',
        hue: 14,
        size: 'wide',
    },
    {
        title: 'Trà đêm',
        eyebrow: 'Mùa thu · 2026',
        desc: 'Sáu loại trà phối từ ba vùng, hộp gỗ, bán theo phiên.',
        href: '/categories/tra',
        hue: 64,
        size: 'square',
    },
];

export function FeaturedCollections() {
    return (
        <section className="bg-bone">
            <Container size="xl" className="py-20 md:py-28">
                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                    <div>
                        <p className="eyebrow">Bộ sưu tập</p>
                        <h2 className="mt-3 font-display text-3xl md:text-5xl tracking-tight text-ink">
                            Ba câu chuyện đang trên kệ.
                        </h2>
                    </div>
                    <Link
                        href="/categories"
                        className="group inline-flex items-center gap-1 text-sm text-ink/80 hover:text-ember"
                    >
                        Xem toàn bộ bộ sưu tập
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                </div>

                {/* Asymmetric: 1col mobile → 2col md → 3col lg, with bento heights */}
                <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3 lg:auto-rows-[280px]">
                    {collections.map((c, i) => (
                        <Link
                            key={c.title}
                            href={c.href}
                            className={
                                'group relative overflow-hidden border border-haze hover:border-ink/40 transition-colors lift ' +
                                (i === 0 ? 'lg:row-span-2 lg:h-full ' : '') +
                                (i === 1 ? 'lg:col-span-2 lg:h-full ' : '') +
                                'min-h-[280px]'
                            }
                            style={{
                                backgroundColor: `oklch(0.93 0.045 ${c.hue})`,
                            }}
                        >
                            <div className="grain absolute inset-0 opacity-40 pointer-events-none" />

                            <span
                                aria-hidden="true"
                                className="absolute -right-6 -bottom-6 font-display text-[14rem] leading-none text-ink/10 pointer-events-none"
                            >
                                {c.title[0]}
                            </span>

                            <div className="relative z-10 flex h-full flex-col justify-end p-7">
                                <span className="eyebrow text-ink/70">{c.eyebrow}</span>
                                <h3 className="mt-3 font-display text-3xl md:text-4xl tracking-tight text-ink">
                                    {c.title}
                                </h3>
                                <p className="mt-2 max-w-md text-sm text-ink/75 leading-relaxed">
                                    {c.desc}
                                </p>
                                <span className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-ink">
                                    Khám phá
                                    <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                                </span>
                            </div>
                        </Link>
                    ))}
                </div>
            </Container>
        </section>
    );
}
