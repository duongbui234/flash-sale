'use client';

import Link from 'next/link';
import { Plus } from 'lucide-react';
import { ProductCard, useProductsQuery } from '@/modules/product';
import { Authorized, PERMISSIONS } from '@/modules/auth';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';

export default function DashboardProductsPage() {
    const limit = 20;
    const { data, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } =
        useProductsQuery(limit);
    const products = data?.pages.flatMap((page) => page.items) ?? [];

    return (
        <>
            <DashboardPageHeader
                eyebrow="Bán hàng"
                title={`Sản phẩm (${products.length})`}
                desc="Quản lý kho hàng, SKU, biến thể của cửa hàng."
                actions={
                    <Authorized permission={PERMISSIONS.PRODUCT.CREATE}>
                        <Link
                            href="/dashboard/products/new"
                            className="inline-flex items-center gap-2 bg-ink px-4 py-2.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                        >
                            <Plus className="h-4 w-4" />
                            Tạo sản phẩm
                        </Link>
                    </Authorized>
                }
            />

            <DashboardSection>
                {isPending ? (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                        {Array.from({ length: 8 }).map((_, i) => (
                            <div key={i} className="aspect-[4/5] animate-pulse border border-haze bg-haze-soft" />
                        ))}
                    </div>
                ) : products.length === 0 ? (
                    <div className="border border-haze bg-card py-24 text-center">
                        <p className="font-display text-2xl text-ink mb-2">Chưa có sản phẩm</p>
                        <p className="text-sm text-ash">Tạo sản phẩm đầu tiên để mở cửa hàng.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
                        {products.map((product) => (
                            <Link key={product.id} href={`/products/${product.id}`}>
                                <ProductCard product={product} />
                            </Link>
                        ))}
                    </div>
                )}

                {hasNextPage && (
                    <div className="mt-10 flex justify-center">
                        <button
                            onClick={() => fetchNextPage()}
                            disabled={isFetchingNextPage}
                            className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                        >
                            {isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                        </button>
                    </div>
                )}
            </DashboardSection>
        </>
    );
}
