'use client';

import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { useCategoryTreeQuery } from '@/modules/category';
import { Container } from '@/shared/components/layout';

function hueFromText(text: string): number {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
    return (h % 80) + 18;
}

export default function CategoriesIndexPage() {
    const { data, isPending } = useCategoryTreeQuery();
    const roots = data ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="xl" className="py-14 md:py-24">
                    <p className="eyebrow">Bộ sưu tập</p>
                    <h1 className="mt-4 font-display text-4xl md:text-6xl lg:text-7xl tracking-tight text-ink">
                        Câu chuyện theo chủ đề.
                    </h1>
                    <p className="mt-5 max-w-2xl text-base leading-relaxed text-ash">
                        Mỗi bộ sưu tập là một cách Lửa nhìn hàng hóa — không phải qua category lạnh
                        lùng của hệ thống, mà qua câu chuyện của người làm và mùa của năm.
                    </p>
                </Container>
            </section>

            <section className="py-12 md:py-20">
                <Container size="xl">
                    {isPending ? (
                        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                            {Array.from({ length: 6 }).map((_, i) => (
                                <div key={i} className="h-64 animate-pulse border border-haze bg-haze-soft" />
                            ))}
                        </div>
                    ) : roots.length === 0 ? (
                        <div className="border border-haze bg-card py-24 text-center">
                            <p className="font-display text-2xl text-ink mb-2">Chưa có bộ sưu tập</p>
                            <p className="text-sm text-ash">Hệ thống đang chờ admin lên kệ.</p>
                        </div>
                    ) : (
                        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                            {roots.map((root, i) => {
                                const hue = hueFromText(root.id);
                                return (
                                    <Link
                                        key={root.id}
                                        href={`/categories/${root.slug}`}
                                        className="lift group relative isolate flex h-64 flex-col justify-end overflow-hidden border border-haze hover:border-ink/40 transition-colors"
                                        style={{ backgroundColor: `oklch(0.93 0.05 ${hue})` }}
                                    >
                                        <div className="grain absolute inset-0 opacity-40 pointer-events-none" />
                                        <span
                                            aria-hidden="true"
                                            className="absolute -bottom-8 -right-4 font-display text-[12rem] leading-none text-ink/10"
                                        >
                                            {String(i + 1).padStart(2, '0')}
                                        </span>
                                        <div className="relative z-10 p-6">
                                            <p className="eyebrow text-ink/70 mb-2">
                                                {root.children?.length ?? 0} mục con
                                            </p>
                                            <h3 className="font-display text-2xl md:text-3xl tracking-tight text-ink">
                                                {root.name}
                                            </h3>
                                            <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-ink">
                                                Khám phá
                                                <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                                            </span>
                                        </div>
                                    </Link>
                                );
                            })}
                        </div>
                    )}
                </Container>
            </section>
        </div>
    );
}
