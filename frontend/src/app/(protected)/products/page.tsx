'use client';

import { useEffect, useState } from 'react';
import { productService, ProductCard } from '@/modules/product';
import type { Product } from '@/modules/product';
import { Authorized, PERMISSIONS } from '@/modules/auth';
import { ROUTES } from '@/config/routes';
import Link from 'next/link';

export default function ProductsPage() {
    const [products, setProducts] = useState<Product[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const limit = 20;

    useEffect(() => {
        setLoading(true);
        productService
            .getAll(page, limit)
            .then((res: any) => {
                setProducts(res.data.data);
                setTotal(res.data.total);
            })
            .finally(() => setLoading(false));
    }, [page]);

    const totalPages = Math.ceil(total / limit);

    return (
        <div className="min-h-screen bg-gray-50">
            <div className="mx-auto max-w-7xl px-4 py-8">
                <div className="flex items-center justify-between mb-6">
                    <h1 className="text-2xl font-bold text-gray-900">Sản phẩm ({total.toLocaleString()})</h1>
                    <Authorized permission={PERMISSIONS.PRODUCT.CREATE}>
                        <Link
                            href={ROUTES.ADMIN.PRODUCTS_NEW}
                            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-medium transition-colors"
                        >
                            + Tạo sản phẩm
                        </Link>
                    </Authorized>
                </div>

                {loading ? (
                    <div className="text-center py-20 text-gray-400">Đang tải...</div>
                ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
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
        </div>
    );
}
