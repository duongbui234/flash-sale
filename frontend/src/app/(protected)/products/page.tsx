'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Menu } from 'lucide-react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';

import { ProductCard, useProductsQuery } from '@/modules/product';
import { Authorized, PERMISSIONS } from '@/modules/auth';
import { CategorySidebar, CategoryBreadcrumb } from '@/modules/category';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';

type ProductSort = 'recent' | 'popular' | 'price_asc' | 'price_desc';

export default function ProductsPage() {
    const limit = 20;
    const router = useRouter();
    const searchParams = useSearchParams();
    const categoryId = searchParams.get('categoryId') || null;

    // Phase 5.6 — sort + flash sale filter state (local, không sync URL để giữ scope diff nhỏ).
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

    // Đồng bộ click sidebar → URL searchParam, giữ các param khác (search/sort/price) cho tương lai.
    // Slug không dùng trong filter mode (chỉ cần id) — prefix `_` để báo hiệu intentionally unused.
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
        <div className="min-h-screen bg-gray-50">
            <div className="mx-auto max-w-7xl px-4 py-6">
                {/* Trigger drawer trên mobile (<lg). Desktop dùng aside cố định bên trái. */}
                <div className="lg:hidden mb-4">
                    <Button variant="outline" size="sm" onClick={() => setDrawerOpen(true)}>
                        <Menu className="h-4 w-4 mr-2" />
                        Danh mục
                    </Button>
                </div>

                <div className="flex gap-6">
                    <aside className="hidden lg:block w-60 shrink-0">
                        <h2 className="font-semibold mb-3 px-2">Danh mục</h2>
                        <CategorySidebar selectedId={categoryId} onSelect={handleSelectCategory} />
                    </aside>

                    <main className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
                            <h1 className="text-2xl font-bold text-gray-900">Sản phẩm ({products.length})</h1>
                            <Authorized permission={PERMISSIONS.PRODUCT.CREATE}>
                                <Link
                                    href={ROUTES.ADMIN.PRODUCTS_NEW}
                                    className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-medium transition-colors"
                                >
                                    + Tạo sản phẩm
                                </Link>
                            </Authorized>
                        </div>

                        {categoryId && (
                            <div className="mb-4">
                                <CategoryBreadcrumb categoryId={categoryId} mode="filter" />
                            </div>
                        )}

                        {/* Phase 5.6 — Flash Sale toggle + sort dropdown.
                            Đặt sau breadcrumb để giữ thứ tự visual: category → filter chips → grid. */}
                        <div className="flex items-center gap-3 mb-4">
                            <button
                                type="button"
                                onClick={() => setIsFlashSale((v) => !v)}
                                className={`px-3 py-1.5 rounded-full border text-sm transition-colors ${
                                    isFlashSale
                                        ? 'bg-red-500 text-white border-red-500'
                                        : 'bg-white text-gray-700 hover:bg-red-50'
                                }`}
                            >
                                🔥 Flash Sale
                            </button>
                            <select
                                value={sort}
                                onChange={(e) => setSort(e.target.value as ProductSort)}
                                className="ml-auto border rounded px-2 py-1 text-sm bg-white"
                            >
                                <option value="recent">Mới nhất</option>
                                <option value="popular">Phổ biến</option>
                                <option value="price_asc">Giá thấp → cao</option>
                                <option value="price_desc">Giá cao → thấp</option>
                            </select>
                        </div>

                        {isPending ? (
                            <div className="text-center py-20 text-gray-400">Đang tải...</div>
                        ) : products.length === 0 ? (
                            <div className="text-center py-20">
                                <p className="text-gray-500 mb-4">Không có sản phẩm trong danh mục này</p>
                                {categoryId && (
                                    <button
                                        onClick={() => handleSelectCategory('', '')}
                                        className="text-blue-600 hover:underline text-sm"
                                    >
                                        Xem tất cả sản phẩm
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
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
                    </main>
                </div>
            </div>

            {/* Mobile drawer trượt từ trái — dùng @base-ui Dialog primitive trực tiếp để override
                positioning (Dialog wrapper centered, không phù hợp với drawer). */}
            <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
                <DialogPrimitive.Portal>
                    <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 duration-150" />
                    <DialogPrimitive.Popup className="fixed top-0 left-0 z-50 h-full w-72 max-w-[85vw] bg-background p-4 shadow-xl outline-none data-open:animate-in data-open:slide-in-from-left data-closed:animate-out data-closed:slide-out-to-left duration-200 overflow-y-auto">
                        <DialogPrimitive.Title className="font-semibold mb-3">Danh mục</DialogPrimitive.Title>
                        <CategorySidebar selectedId={categoryId} onSelect={handleSelectCategory} />
                    </DialogPrimitive.Popup>
                </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
        </div>
    );
}
