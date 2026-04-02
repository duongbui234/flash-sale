'use client';

import { Product } from '../types/product.types';
import { getPriceRange } from '@/shared/lib/utils/formatters';

interface ProductCardProps {
    product: Product;
}

export default function ProductCard({ product }: ProductCardProps) {
    const activeSkus = product.skus.filter((s) => s.status === 1);
    const totalStock = activeSkus.reduce(
        (sum, s) => sum + (s.inventory?.totalStock ?? 0), 0);

    return (
        <div className="group cursor-pointer rounded-lg border border-gray-200 bg-white overflow-hidden shadow-sm transition-all hover:shadow-md hover:-translate-y-1">
            {/* Ảnh placeholder */}
            <div className="aspect-square bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center">
                <span className="text-4xl">📦</span>
            </div>

            <div className="p-3">
                {/* Tên sản phẩm — 2 dòng max */}
                <h3 className="text-sm line-clamp-2 min-h-[2.5rem] text-gray-800">
                    {product.name}
                </h3>

                {/* Giá — format Shopee */}
                <p className="mt-1 text-base font-semibold text-red-500">
                    {activeSkus.length > 0 ? getPriceRange(activeSkus) : 'Liên hệ'}
                </p>

                {/* Tồn kho */}
                <p className="mt-1 text-xs text-gray-400">
                    {totalStock > 0 ? `Còn ${totalStock} sản phẩm` : 'Hết hàng'}
                </p>
            </div>
        </div>
    );
}
