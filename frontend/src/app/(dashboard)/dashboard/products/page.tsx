'use client';

import { useState } from 'react';
import { ProductCard, useProductsQuery } from '@/modules/product';
import { Authorized, PERMISSIONS } from '@/modules/auth';
import Link from 'next/link';

export default function DashboardProductsPage() {
    const [page, setPage] = useState(1);
    const limit = 20;
    const { data, isPending, isFetching } = useProductsQuery(page, limit);

    const products = data?.data ?? [];
    const total = data?.total ?? 0;
    const totalPages = Math.ceil(total / limit);

    return (
        <div>
            <div className="flex items-center justify-between mb-6">
                <h1 className="text-2xl font-bold text-gray-900">Quản lý sản phẩm ({total.toLocaleString()})</h1>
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
                <div
                    className={`grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 ${isFetching ? 'opacity-60 transition-opacity' : ''}`}
                >
                    {products.map((product) => (
                        <Link key={product.id} href={`/products/${product.id}`}>
                            <ProductCard product={product} />
                        </Link>
                    ))}
                </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
                <div className="mt-8 flex justify-center gap-2">
                    <button
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={page === 1}
                        className="rounded-lg border px-4 py-2 text-sm disabled:opacity-30"
                    >
                        ← Trước
                    </button>
                    <span className="flex items-center px-4 text-sm text-gray-600">
                        Trang {page} / {totalPages}
                    </span>
                    <button
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        disabled={page === totalPages}
                        className="rounded-lg border px-4 py-2 text-sm disabled:opacity-30"
                    >
                        Sau →
                    </button>
                </div>
            )}
        </div>
    );
}
