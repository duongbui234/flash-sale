'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Menu, SlidersHorizontal, Plus, Flame } from 'lucide-react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';

import { ProductCard, useProductsQuery } from '@/modules/product';
import { Authorized, PERMISSIONS } from '@/modules/auth';
import { CategorySidebar, CategoryBreadcrumb } from '@/modules/category';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { cn } from '@/lib/utils';

type ProductSort = 'recent' | 'popular' | 'price_asc' | 'price_desc';

const sortLabels: Record<ProductSort, string> = {
    recent: 'Mới nhất',
    popular: 'Phổ biến',
    price_asc: 'Giá thấp → cao',
    price_desc: 'Giá cao → thấp',
};

export default function ProductsPage() {
    const limit = 24;
    const router = useRouter();
    const searchParams = useSearchParams();
    const categoryId = searchParams.get('categoryId') || null;

    const [sort, setSort] = useState<ProductSort>('recent');
    const [isFlashSale, setIsFlashSale] = useState(false);

    const { data, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useProductsQuery({
        limit,
        categoryId,
        sort,
        isFlashSale: isFlashSale || undefined,
    });
    const products = data?.pages.flatMap((page) => page.items) ?? [];

    const [drawerOpen, setDrawerOpen] = useState(false);

    const handleSelectCategory = (id: string, _slug: string) => {
        void _slug;
        const params = new URLSearchParams(searchParams.toString());
        if (id) params.set('categoryId', id);
        else params.delete('categoryId');
        const qs = params.toString();
        router.push(qs ? `/products?${qs}` : '/products');
        setDrawerOpen(false);
    };

    return (
        <div className="bg-bone">
            {/* Editorial section title strip */}
            <section className="border-b border-haze bg-bone">
                <Container size="xl" className="flex flex-col gap-4 py-12 md:flex-row md:items-end md:justify-between md:py-16">
                    <div>
                        <p className="eyebrow">Cửa hàng</p>
                        <h1 className="mt-2 font-display text-4xl md:text-5xl tracking-tight text-ink">
                            Tất cả sản phẩm
                        </h1>
                        <p className="mt-2 text-sm text-ash">
                            {products.length > 0
                                ? `${products.length} sản phẩm đang hiển thị`
                                : 'Đang tải các sản phẩm trên kệ…'}
                        </p>
                    </div>
                    <Authorized permission={PERMISSIONS.PRODUCT.CREATE}>
                        <Link
                            href={ROUTES.DASHBOARD.PRODUCTS_NEW}
                            className="self-start md:self-auto inline-flex items-center gap-2 bg-ink text-bone px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase hover:bg-rust transition-colors"
                        >
                            <Plus className="h-4 w-4" />
                            Sản phẩm mới
                        </Link>
                    </Authorized>
                </Container>
            </section>

            <Container size="xl" className="grid gap-10 py-10 lg:grid-cols-[240px_1fr] lg:gap-12">
                {/* Mobile filter trigger */}
                <div className="flex items-center justify-between lg:hidden">
                    <button
                        type="button"
                        onClick={() => setDrawerOpen(true)}
                        className="inline-flex items-center gap-2 border border-ink px-4 py-2.5 text-[12px] font-medium tracking-[0.15em] uppercase text-ink"
                    >
                        <Menu className="h-4 w-4" />
                        Danh mục
                    </button>
                    <select
                        value={sort}
                        onChange={(e) => setSort(e.target.value as ProductSort)}
                        className="border border-haze bg-card px-3 py-2.5 text-sm text-ink"
                        aria-label="Sắp xếp"
                    >
                        {(Object.entries(sortLabels) as [ProductSort, string][]).map(([k, v]) => (
                            <option key={k} value={k}>
                                {v}
                            </option>
                        ))}
                    </select>
                </div>

                {/* Desktop sidebar */}
                <aside className="hidden lg:block">
                    <div className="sticky top-28 space-y-8">
                        <div>
                            <h3 className="eyebrow mb-4">Danh mục</h3>
                            <CategorySidebar selectedId={categoryId} onSelect={handleSelectCategory} />
                        </div>

                        <div className="rule" />

                        <div>
                            <h3 className="eyebrow mb-3 flex items-center gap-1.5">
                                <SlidersHorizontal className="h-3 w-3" />
                                Bộ lọc
                            </h3>
                            <button
                                type="button"
                                onClick={() => setIsFlashSale((v) => !v)}
                                className={cn(
                                    'flex w-full items-center justify-between border px-4 py-3 text-sm transition-colors',
                                    isFlashSale
                                        ? 'border-ember bg-ember-soft text-rust'
                                        : 'border-haze hover:border-ink text-ink',
                                )}
                            >
                                <span className="inline-flex items-center gap-2">
                                    <Flame className="h-4 w-4" />
                                    Đang flash sale
                                </span>
                                <span className="font-mono tabular text-xs">
                                    {isFlashSale ? 'ON' : 'OFF'}
                                </span>
                            </button>
                        </div>
                    </div>
                </aside>

                <main className="min-w-0">
                    {/* Desktop sort row */}
                    <div className="hidden lg:flex items-center justify-between border-b border-haze pb-4 mb-8">
                        {categoryId ? (
                            <CategoryBreadcrumb categoryId={categoryId} mode="filter" />
                        ) : (
                            <span className="text-sm text-ash">Toàn bộ kệ hàng</span>
                        )}
                        <div className="flex items-center gap-3">
                            <span className="text-[11px] uppercase tracking-[0.18em] text-ash">
                                Sắp xếp
                            </span>
                            <select
                                value={sort}
                                onChange={(e) => setSort(e.target.value as ProductSort)}
                                className="border-b border-ink bg-transparent py-1 text-sm text-ink focus:outline-none"
                            >
                                {(Object.entries(sortLabels) as [ProductSort, string][]).map(([k, v]) => (
                                    <option key={k} value={k}>
                                        {v}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {isPending ? (
                        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4">
                            {Array.from({ length: 12 }).map((_, i) => (
                                <div key={i} className="aspect-[4/5] animate-pulse border border-haze bg-haze-soft" />
                            ))}
                        </div>
                    ) : products.length === 0 ? (
                        <div className="border border-haze py-24 text-center bg-card">
                            <p className="font-display text-2xl text-ink mb-2">Chưa có sản phẩm</p>
                            <p className="text-sm text-ash mb-6">Phiên chưa lên kệ hoặc danh mục này trống.</p>
                            {categoryId && (
                                <button
                                    onClick={() => handleSelectCategory('', '')}
                                    className="text-sm text-ink underline underline-offset-4 hover:text-ember"
                                >
                                    Xem tất cả sản phẩm
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4">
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
                </main>
            </Container>

            {/* Mobile drawer */}
            <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
                <DialogPrimitive.Portal>
                    <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-ink/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 duration-150" />
                    <DialogPrimitive.Popup className="fixed top-0 left-0 z-50 h-full w-80 max-w-[85vw] bg-bone p-6 shadow-xl outline-none data-open:animate-in data-open:slide-in-from-left data-closed:animate-out data-closed:slide-out-to-left duration-200 overflow-y-auto">
                        <DialogPrimitive.Title className="eyebrow mb-5 block">Danh mục</DialogPrimitive.Title>
                        <CategorySidebar selectedId={categoryId} onSelect={handleSelectCategory} />
                        <div className="rule my-8" />
                        <button
                            type="button"
                            onClick={() => {
                                setIsFlashSale((v) => !v);
                                setDrawerOpen(false);
                            }}
                            className={cn(
                                'flex w-full items-center justify-between border px-4 py-3 text-sm',
                                isFlashSale
                                    ? 'border-ember bg-ember-soft text-rust'
                                    : 'border-haze text-ink',
                            )}
                        >
                            <span className="inline-flex items-center gap-2">
                                <Flame className="h-4 w-4" />
                                Đang flash sale
                            </span>
                            <span className="font-mono tabular text-xs">
                                {isFlashSale ? 'ON' : 'OFF'}
                            </span>
                        </button>
                    </DialogPrimitive.Popup>
                </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
        </div>
    );
}
