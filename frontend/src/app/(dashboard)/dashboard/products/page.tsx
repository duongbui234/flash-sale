'use client';

import { ProductCard, useProductsQuery } from '@/modules/product';
import { Authorized, PERMISSIONS } from '@/modules/auth';
import Link from 'next/link';

export default function DashboardProductsPage() {
    const limit = 20;
    const { data, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useProductsQuery(limit);

    const products = data?.pages.flatMap((page) => page.items) ?? [];

    return (
        <div>
            <div className="flex items-center justify-between mb-6">
                <h1 className="text-2xl font-bold text-gray-900">Quản lý sản phẩm ({products.length})</h1>
                <Authorized permission={PERMISSIONS.PRODUCT.CREATE}>
                    <Link
                        href="/dashboard/products/new"
                        className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-medium transition-colors"
                    >
                        + Tạo sản phẩm
                    </Link>
                </Authorized>
            </div>

            {isPending ? (
                <div className="text-center py-20 text-gray-400">Đang tải...</div>
            ) : products.length === 0 ? (
                <div className="text-center py-20 text-gray-400">Chưa có sản phẩm nào</div>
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
        </div>
    );
}
