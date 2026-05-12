'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useProductDetailQuery, VariantSelector } from '@/modules/product';
import type { ProductSku } from '@/modules/product';
import { useAddCartItemMutation } from '@/modules/cart';
import { RatingSummary, ReviewList } from '@/modules/review';
import { ROUTES } from '@/config/routes';
import { formatPrice, getPriceRange } from '@/shared/lib/utils/formatters';

export default function ProductDetailPage() {
    const params = useParams();
    const router = useRouter();
    const id = params.id as string;

    const { data: product, isPending, error } = useProductDetailQuery(id);

    const [selectedSku, setSelectedSku] = useState<ProductSku | null>(null);
    const [quantity, setQuantity] = useState(1);

    const addToCart = useAddCartItemMutation();

    // Auto-select single SKU khi product load xong và không có attributes (sản phẩm đơn)
    useEffect(() => {
        if (product && product.attributes.length === 0) {
            const activeSku = product.skus.find((s: ProductSku) => s.status === 1);
            if (activeSku) setSelectedSku(activeSku);
        }
    }, [product]);

    if (isPending) return <div className="py-20 text-center text-gray-500">Đang tải...</div>;
    if (error || !product)
        return <div className="py-20 text-center text-red-500">Không thể tải thông tin sản phẩm.</div>;

    // Tính toán giá hiển thị: Nếu đã chọn SKU thì hiện giá SKU, nếu chưa thì hiện khoảng giá
    const displayPrice = selectedSku
        ? formatPrice(selectedSku.price)
        : getPriceRange(product.skus.filter((s) => s.status === 1));
    const originalPrice = selectedSku?.originalPrice;

    // Tính toán tồn kho hiển thị
    const totalInventoryCount = product.skus
        .filter((s) => s.status === 1)
        .reduce((sum, s) => sum + (s.inventory?.totalStock ?? 0), 0);

    const displayStock = selectedSku ? (selectedSku.inventory?.totalStock ?? 0) : totalInventoryCount;

    const canBuy = !!selectedSku || product.attributes.length === 0;
    const isAdding = addToCart.isPending;
    
    const decrementQty = () => setQuantity((q) => Math.max(1, q - 1));
    const incrementQty = () => setQuantity((q) => Math.min(displayStock || 1, q + 1));

    const handleAddToCart = async () => {
        // Sản phẩm đơn (không có attributes) đã auto-select SKU; sản phẩm có biến thể buộc chọn
        const sku = selectedSku ?? product.skus.find((s) => s.status === 1);
        if (!sku) return;
        await addToCart.mutateAsync({ skuId: sku.id, quantity });
    };

    const handleBuyNow = async () => {
        try {
            await handleAddToCart();
            router.push(ROUTES.CART);
        } catch {
            // Mutation đã show toast lỗi qua useAddCartItemMutation; không redirect
        }
    };

    return (
        <div className="min-h-screen bg-gray-50 py-8">
            <div className="mx-auto max-w-7xl px-4">
                <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:gap-12 rounded-lg bg-white p-6 shadow-sm">
                    {/* Cột trái: Gallery ảnh (Tạm thời là placeholder) */}
                    <div className="flex flex-col gap-4">
                        <div className="aspect-square w-full rounded-lg bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center border border-gray-100">
                            <span className="text-8xl">📦</span>
                        </div>
                        {/* Thumbnails placeholder */}
                        <div className="flex gap-2">
                            {[1, 2, 3, 4].map((i) => (
                                <div
                                    key={i}
                                    className="h-20 w-20 rounded-md bg-gray-100 border border-gray-200 cursor-pointer hover:border-red-500 flex items-center justify-center"
                                >
                                    <span className="text-2xl">📦</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Cột phải: Thông tin sản phẩm */}
                    <div className="flex flex-col">
                        <h1 className="text-2xl font-semibold text-gray-900 leading-snug">{product.name}</h1>

                        {/* Giá */}
                        <div className="mt-4 flex items-baseline gap-4 rounded-sm bg-gray-50 px-4 py-3">
                            <span className="text-3xl font-medium text-red-600">{displayPrice}</span>
                            {originalPrice && originalPrice > (selectedSku?.price ?? 0) && (
                                <span className="text-base text-gray-400 line-through">
                                    {formatPrice(originalPrice)}
                                </span>
                            )}
                            {originalPrice && selectedSku && originalPrice > selectedSku.price && (
                                <span className="rounded-sm bg-red-100 px-1 py-0.5 text-xs font-semibold text-red-600">
                                    -{Math.round(((originalPrice - selectedSku.price) / originalPrice) * 100)}%
                                </span>
                            )}
                        </div>

                        {/* Chọn thuộc tính (Màu sắc, kích thước...) */}
                        <div className="mt-8 border-t border-gray-100 pt-6">
                            <VariantSelector
                                attributes={product.attributes}
                                skus={product.skus}
                                onSkuChange={setSelectedSku}
                            />
                        </div>

                        {/* Số lượng & Tồn kho */}
                        <div className="mt-8 flex items-center gap-6 border-t border-gray-100 pt-6">
                            <span className="text-sm font-medium text-gray-700 w-24">Số Lượng</span>
                            <div className="flex items-center rounded-sm border border-gray-300">
                                <button
                                    type="button"
                                    onClick={decrementQty}
                                    disabled={quantity <= 1}
                                    className="px-3 py-1 text-gray-600 hover:bg-gray-100 border-r border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    -
                                </button>
                                <input
                                    type="number"
                                    className="w-12 text-center text-sm outline-none"
                                    value={quantity}
                                    min={1}
                                    max={displayStock}
                                    onChange={(e) => {
                                        const next = Number(e.target.value);
                                        if (Number.isNaN(next) || next < 1) return;
                                        setQuantity(Math.min(displayStock || 1, next));
                                    }}
                                />
                                <button
                                    type="button"
                                    onClick={incrementQty}
                                    disabled={quantity >= displayStock}
                                    className="px-3 py-1 text-gray-600 hover:bg-gray-100 border-l border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    +
                                </button>
                            </div>
                            <span className="text-sm text-gray-500">{displayStock} sản phẩm có sẵn</span>
                        </div>

                        {/* Nút hành động */}
                        <div className="mt-8 flex gap-4">
                            <button
                                type="button"
                                onClick={handleAddToCart}
                                disabled={!canBuy || isAdding || displayStock < 1}
                                className="flex-1 rounded-sm border border-red-500 bg-red-50 py-3 text-red-600 hover:bg-red-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {}
                                {isAdding ? 'Đang thêm...' : 'Thêm Vào Giỏ Hàng'}
                            </button>
                            <button
                                type="button"
                                onClick={handleBuyNow}
                                disabled={!canBuy || isAdding || displayStock < 1}
                                className="flex-1 rounded-sm bg-red-600 py-3 text-white hover:bg-red-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {isAdding ? 'Đang xử lý...' : 'Mua Ngay'}
                            </button>
                        </div>

                        {!selectedSku && product.attributes.length > 0 && (
                            <p className="mt-2 text-sm text-red-500 text-center">Vui lòng chọn phân loại hàng</p>
                        )}

                        {/* Chi tiết sản phẩm */}
                        <div className="mt-12">
                            <h2 className="text-lg font-medium text-gray-900 border-b pb-2">Chi tiết sản phẩm</h2>
                            <div className="mt-4 text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">
                                {product.description || 'Đang cập nhật...'}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Phase 5.5 — Khu vực đánh giá. Chỉ render summary khi BE có field rating
                    (product cũ chưa aggregate có thể vẫn = undefined). ReviewList luôn render
                    để vẫn có khung "Chưa có đánh giá nào" khi reviewCount = 0. */}
                <div className="mt-6 space-y-4">
                    {product.avgRating !== undefined && (
                        <RatingSummary
                            rating={{
                                avgRating: product.avgRating != null ? Number(product.avgRating) : null,
                                reviewCount: product.reviewCount ?? 0,
                                starDistribution: product.starDistribution ?? {
                                    '1': 0,
                                    '2': 0,
                                    '3': 0,
                                    '4': 0,
                                    '5': 0,
                                },
                            }}
                        />
                    )}
                    <ReviewList productId={product.id} />
                </div>
            </div>
        </div>
    );
}
