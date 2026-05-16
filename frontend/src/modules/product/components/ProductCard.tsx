'use client';

import { Product } from '../types/product.types';

function formatVND(amount: number | string): string {
    return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount));
}

function formatPriceRange(
    min: number | string | null | undefined,
    max: number | string | null | undefined,
): string {
    if (min == null || max == null) return 'Liên hệ';
    const n1 = Number(min),
        n2 = Number(max);
    if (!isFinite(n1) || !isFinite(n2)) return 'Liên hệ';
    if (n1 === n2) return formatVND(n1);
    return `${formatVND(n1)} - ${formatVND(n2)}`;
}

interface ProductCardProps {
    product: Product;
}

export default function ProductCard({ product }: ProductCardProps) {
    const stock = product.totalStock ?? 0;
    const rating = product.avgRating != null ? Number(product.avgRating) : null;

    return (
        <div className="group cursor-pointer rounded-lg border border-gray-200 bg-white overflow-hidden shadow-sm transition-all hover:shadow-md hover:-translate-y-1">
            <div className="relative aspect-square bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center">
                <span className="text-4xl">📦</span>
                {product.isFlashSale && (
                    <span className="absolute top-2 left-2 bg-red-500 text-white text-xs px-2 py-0.5 rounded font-semibold">
                        🔥 Flash Sale
                    </span>
                )}
            </div>

            <div className="p-3">
                <h3 className="text-sm line-clamp-2 min-h-[2.5rem] text-gray-800">{product.name}</h3>

                <p className="mt-1 text-base font-semibold text-red-500">
                    {product.isFlashSale && product.flashSalePrice
                        ? formatVND(product.flashSalePrice)
                        : formatPriceRange(product.minPrice, product.maxPrice)}
                </p>

                {rating != null && rating > 0 && (
                    <p className="mt-1 text-xs text-gray-500 flex items-center gap-1">
                        <span className="text-yellow-400">★</span>
                        {rating.toFixed(1)}
                        <span className="text-gray-400">({product.reviewCount ?? 0})</span>
                    </p>
                )}

                <p className="mt-1 text-xs text-gray-400">
                    {stock > 0 ? `Còn ${stock} sản phẩm` : 'Hết hàng'}
                </p>
            </div>
        </div>
    );
}
