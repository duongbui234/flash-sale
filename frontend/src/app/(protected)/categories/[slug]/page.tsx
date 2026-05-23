'use client';

import { use } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { useCategoryBySlugQuery, CategoryBreadcrumb } from '@/modules/category';
import { ProductCard, useProductsQuery } from '@/modules/product';
import { Container } from '@/shared/components/layout';

interface Props {
    params: Promise<{ slug: string }>;
}

export default function CategoryPage({ params }: Props) {
    const { slug } = use(params);
    const { node, isLoading } = useCategoryBySlugQuery(slug);

    if (isLoading) {
        return (
            <Container size="xl" className="py-20 space-y-4">
                <div className="h-4 w-1/3 animate-pulse bg-haze-soft" />
                <div className="h-12 w-1/2 animate-pulse bg-haze-soft" />
                <div className="h-4 w-2/3 animate-pulse bg-haze-soft" />
            </Container>
        );
    }

    if (!node) notFound();

    return <CategoryContent node={node} />;
}

function CategoryContent({
    node,
}: {
    node: NonNullable<ReturnType<typeof useCategoryBySlugQuery>['node']>;
}) {
    const subCategories = node.children ?? [];
    const { data, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useProductsQuery({
        limit: 24,
        categoryId: node.id,
    });
    const products = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="xl" className="py-14 md:py-20">
                    <CategoryBreadcrumb categoryId={node.id} mode="browse" />
                    <h1 className="mt-6 font-display text-4xl md:text-6xl tracking-tight text-ink">
                        {node.name}
                    </h1>
                    <p className="mt-4 max-w-2xl text-base leading-relaxed text-ash">
                        Tuyển chọn sản phẩm thuộc danh mục <em>{node.name.toLowerCase()}</em>.
                    </p>
                </Container>
            </section>

            {subCategories.length > 0 && (
                <section className="border-b border-haze py-12 md:py-16">
                    <Container size="xl">
                        <h2 className="eyebrow mb-6">Danh mục con</h2>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                            {subCategories.map((child) => (
                                <Link
                                    key={child.id}
                                    href={`/categories/${child.slug}`}
                                    className="group flex items-center justify-between border border-haze bg-card px-5 py-4 hover:border-ink transition-colors"
                                >
                                    <span className="font-medium text-ink">{child.name}</span>
                                    <ArrowUpRight className="h-4 w-4 text-ash transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink" />
                                </Link>
                            ))}
                        </div>
                    </Container>
                </section>
            )}

            <section className="py-12 md:py-16">
                <Container size="xl">
                    <div className="flex items-end justify-between border-b border-haze pb-4 mb-8">
                        <h2 className="eyebrow">Sản phẩm</h2>
                        <span className="text-sm text-ash tabular">
                            {products.length} món
                        </span>
                    </div>

                    {isPending ? (
                        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                            {Array.from({ length: 10 }).map((_, i) => (
                                <div key={i} className="aspect-[4/5] animate-pulse border border-haze bg-haze-soft" />
                            ))}
                        </div>
                    ) : products.length === 0 ? (
                        <div className="border border-haze bg-card py-24 text-center">
                            <p className="font-display text-2xl text-ink mb-2">Chưa có sản phẩm</p>
                            <p className="text-sm text-ash">
                                Danh mục này đang chờ phiên tới.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                            {products.map((product) => (
                                <Link key={product.id} href={`/products/${product.id}`}>
                                    <ProductCard product={product} />
                                </Link>
                            ))}
                        </div>
                    )}

                    {hasNextPage && (
                        <div className="mt-12 flex justify-center">
                            <button
                                onClick={() => fetchNextPage()}
                                disabled={isFetchingNextPage}
                                className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                            >
                                {isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                            </button>
                        </div>
                    )}
                </Container>
            </section>
        </div>
    );
}
