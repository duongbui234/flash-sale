'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { productService } from '@/features/product/product.service';
import { Product, ProductSku } from '@/features/product/product.types';
import { formatPrice, getPriceRange } from '@/shared/lib/format';
import VariantSelector from '@/features/product/components/VariantSelector';

export default function ProductDetailPage() {
    const params = useParams();
    const id = params.id as string;

    const [product, setProduct] = useState<Product | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // SKU được chọn sau khi tương tác với VariantSelector
    const [selectedSku, setSelectedSku] = useState<ProductSku | null>(null);

    useEffect(() => {
        if (!id) return;

        setLoading(true);
        productService
            .getById(id)
            .then((res: any) => {
                const data = res.data;
                setProduct(data);

                // Nếu sản phẩm không có attributes (sản phẩm đơn), tự động chọn SKU đầu tiên active
                if (data.attributes.length === 0) {
                    const activeSku = data.skus.find((s: ProductSku) => s.status === 1);
                    if (activeSku) {
                         setSelectedSku(activeSku);
                    }
                }
            })
            .catch((err) => {
                setError('Không thể tải thông tin sản phẩm.');
                console.error(err);
            })
            .finally(() => setLoading(false));
    }, [id]);

    if (loading) return <div className="py-20 text-center text-gray-500">Đang tải...</div>;
    if (error || !product) return <div className="py-20 text-center text-red-500">{error || 'Không tìm thấy sản phẩm'}</div>;

    // Tính toán giá hiển thị: Nếu đã chọn SKU thì hiện giá SKU, nếu chưa thì hiện khoảng giá
    const displayPrice = selectedSku ? formatPrice(selectedSku.price) : getPriceRange(product.skus.filter(s => s.status === 1));
    const originalPrice = selectedSku?.originalPrice;
    
    // Tính toán tồn kho hiển thị
    const totalInventoryCount = product.skus
        .filter(s => s.status === 1)
        .reduce((sum, s) => sum + (s.inventory?.totalStock ?? 0), 0);
        
    const displayStock = selectedSku ? (selectedSku.inventory?.totalStock ?? 0) : totalInventoryCount;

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
                                <div key={i} className="h-20 w-20 rounded-md bg-gray-100 border border-gray-200 cursor-pointer hover:border-red-500 flex items-center justify-center">
                                     <span className="text-2xl">📦</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Cột phải: Thông tin sản phẩm */}
                    <div className="flex flex-col">
                        <h1 className="text-2xl font-semibold text-gray-900 leading-snug">
                            {product.name}
                        </h1>

                        {/* Giá */}
                        <div className="mt-4 flex items-baseline gap-4 rounded-sm bg-gray-50 px-4 py-3">
                            <span className="text-3xl font-medium text-red-600">
                                {displayPrice}
                            </span>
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
                                <button className="px-3 py-1 text-gray-600 hover:bg-gray-100 border-r border-gray-300">-</button>
                                <input type="number" className="w-12 text-center text-sm outline-none" defaultValue="1" min="1" max={displayStock}/>
                                <button className="px-3 py-1 text-gray-600 hover:bg-gray-100 border-l border-gray-300">+</button>
                            </div>
                            <span className="text-sm text-gray-500">{displayStock} sản phẩm có sẵn</span>
                        </div>

                        {/* Nút hành động */}
                        <div className="mt-8 flex gap-4">
                            <button 
                                className="flex-1 rounded-sm border border-red-500 bg-red-50 py-3 text-red-600 hover:bg-red-100 transition disabled:opacity-50 disabled:cursor-not-allowed"
                                disabled={!selectedSku && product.attributes.length > 0}
                            >
                                Thêm Vào Giỏ Hàng
                            </button>
                            <button 
                                className="flex-1 rounded-sm bg-red-600 py-3 text-white hover:bg-red-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                                disabled={!selectedSku && product.attributes.length > 0}
                            >
                                Mua Ngay
                            </button>
                        </div>
                        
                        {!selectedSku && product.attributes.length > 0 && (
                            <p className="mt-2 text-sm text-red-500 text-center">Vui lòng chọn phân loại hàng</p>
                        )}
                        
                        {/* Chi tiết sản phẩm */}
                        <div className="mt-12">
                            <h2 className="text-lg font-medium text-gray-900 border-b pb-2">Chi tiết sản phẩm</h2>
                            <div className="mt-4 text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">
                                {product.description || "Đang cập nhật..."}
                            </div>
                        </div>
                        
                    </div>
                </div>
            </div>
        </div>
    );
}
