'use client';

import { use } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { useCategoryBySlugQuery, CategoryBreadcrumb } from '@/modules/category';
import { ProductCard, useProductsQuery } from '@/modules/product';

interface Props {
    params: Promise<{ slug: string }>;
}

export default function CategoryPage({ params }: Props) {
    const { slug } = use(params);
    const { node, isLoading } = useCategoryBySlugQuery(slug);

    if (isLoading) {
        return (
            <div className="mx-auto max-w-7xl px-4 py-8">
                <div className="h-8 bg-muted rounded w-1/3 animate-pulse mb-4" />
                <div className="h-4 bg-muted rounded w-1/2 animate-pulse" />
            </div>
        );
    }

    if (!node) notFound();

    return <CategoryContent node={node} />;
}

function CategoryContent({ node }: { node: NonNullable<ReturnType<typeof useCategoryBySlugQuery>['node']> }) {
    const subCategories = node.children ?? [];
    const { data, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useProductsQuery({
        limit: 20,
        categoryId: node.id,
    });
    const products = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="min-h-screen bg-gray-50">
            <div className="mx-auto max-w-7xl px-4 py-6">
                <CategoryBreadcrumb categoryId={node.id} mode="browse" />

                <h1 className="text-3xl font-bold mt-4 text-gray-900">{node.name}</h1>

                {subCategories.length > 0 && (
                    <section className="mt-6">
                        <h2 className="font-semibold mb-3 text-gray-900">Danh mục con</h2>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                            {subCategories.map((child) => (
                                <Link
                                    key={child.id}
                                    href={`/categories/${child.slug}`}
                                    className="block p-4 border rounded-lg bg-white hover:border-primary hover:shadow-sm transition"
                                >
                                    <div className="font-medium text-gray-900">{child.name}</div>
                                </Link>
                            ))}
                        </div>
                    </section>
                )}

                <section className="mt-8">
                    <h2 className="font-semibold mb-3 text-gray-900">Sản phẩm ({products.length})</h2>
                    {isPending ? (
                        <div className="text-center py-20 text-gray-400">Đang tải...</div>
                    ) : products.length === 0 ? (
                        <div className="text-center py-20">
                            <p className="text-gray-500">Không có sản phẩm trong danh mục này</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                            {products.map((product) => (
                                <Link key={product.id} href={`/products/${product.id}`}>
                                    <ProductCard product={product} />
                                </Link>
                            ))}
                        </div>
                    )}

                    {hasNextPage && (
                        <div className="mt-8 flex justify-center">
                            <button
                                onClick={() => fetchNextPage()}
                                disabled={isFetchingNextPage}
                                className="rounded-lg border px-6 py-2 text-sm hover:bg-gray-100 disabled:opacity-50"
                            >
                                {isFetchingNextPage ? 'Đang tải...' : 'Tải thêm'}
                            </button>
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
