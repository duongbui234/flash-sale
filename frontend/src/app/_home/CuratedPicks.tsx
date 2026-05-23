'use client';

import Link from 'next/link';
import { useProductsQuery, ProductCard } from '@/modules/product';
import { Container } from '@/shared/components/layout';
import { ArrowUpRight } from 'lucide-react';

export function CuratedPicks() {
    const { data, isPending } = useProductsQuery({ limit: 8, sort: 'recent' });
    const products = data?.pages[0]?.items ?? [];

    return (
        <section className="border-t border-haze bg-bone">
            <Container size="xl" className="py-20 md:py-28">
                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                    <div>
                        <p className="eyebrow">Tuyển chọn · Hôm nay</p>
                        <h2 className="mt-3 font-display text-3xl md:text-5xl tracking-tight text-ink">
                            Vừa lên kệ.
                        </h2>
                    </div>
                    <Link
                        href="/products"
                        className="group inline-flex items-center gap-1 text-sm text-ink/80 hover:text-ember"
                    >
                        Toàn bộ cửa hàng
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                </div>

                <div className="mt-12 grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4">
                    {isPending
                        ? Array.from({ length: 8 }).map((_, i) => (
                              <div
                                  key={i}
                                  className="aspect-[4/5] animate-pulse border border-haze bg-haze-soft"
                              />
                          ))
                        : products.slice(0, 8).map((p) => (
                              <Link key={p.id} href={`/products/${p.id}`}>
                                  <ProductCard product={p} />
                              </Link>
                          ))}
                </div>
            </Container>
        </section>
    );
}
