'use client';

import { useState, useEffect } from 'react';
import { ProductAttribute, ProductSku } from '../types/product.types';

interface VariantSelectorProps {
    attributes: ProductAttribute[];
    skus: ProductSku[];
    onSkuChange: (sku: ProductSku | null) => void;
}

export default function VariantSelector({ attributes, skus, onSkuChange }: VariantSelectorProps) {
    // state lưu trữ các tùy chọn user đã chọn. Dạng: { "Color": "Đỏ", "Size": "XXL" }
    const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});

    useEffect(() => {
        // Mỗi khi selectedOptions thay đổi, tìm SKU tương ứng
        // Phải chọn ĐỦ tất cả các thuộc tính thì mới tìm SKU
        if (Object.keys(selectedOptions).length === attributes.length && attributes.length > 0) {
            const matchedSku = skus.find((sku) => {
                // Kiểm tra xem tất cả các key/value trong selectedOptions có khớp với sku.attributes không
                return Object.entries(selectedOptions).every(
                    ([key, value]) => sku.attributes[key] === value
                );
            });

            // Nếu tìm thấy và SKU đang được kích hoạt (status === 1)
            if (matchedSku && matchedSku.status === 1) {
                onSkuChange(matchedSku);
            } else {
                onSkuChange(null); // Không có SKU phù hợp hoặc SKU bị vô hiệu hóa
            }
        } else {
            onSkuChange(null); // Chưa chọn đủ
        }
    }, [selectedOptions, attributes, skus, onSkuChange]);

    const handleSelectOption = (attributeName: string, value: string) => {
        setSelectedOptions((prev) => ({
            ...prev,
            [attributeName]: value,
        }));
    };

    // Trường hợp sản phẩm không có phân loại (chỉ có 1 biến thể mặc định)
    if (attributes.length === 0) {
        return null;
    }

    return (
        <div className="space-y-4">
            {attributes.map((attr) => (
                <div key={attr.id} className="flex flex-col gap-2">
                    <span className="text-sm font-medium text-gray-700 capitalize">
                        {attr.name}
                    </span>
                    <div className="flex flex-wrap gap-2">
                        {attr.values.map((val) => {
                            const isSelected = selectedOptions[attr.name] === val.value;
                            
                            // Nâng cao: Kiểm tra xem value này có khả dụng không (có SKU nào chứa nó không)
                            // Tạm thời bỏ qua logic disable nút phức tạp để giữ file đơn giản
                            // Bạn sẽ thấy trên Shopee nút có thể bị mờ đi nếu hết hàng

                            return (
                                <button
                                    key={val.id}
                                    onClick={() => handleSelectOption(attr.name, val.value)}
                                    className={`
                                        rounded-sm border px-4 py-2 text-sm transition-all
                                        ${
                                            isSelected
                                                ? 'border-red-500 bg-red-50 text-red-600 font-medium'
                                                : 'border-gray-200 bg-white text-gray-700 hover:border-red-500 hover:text-red-500'
                                        }
                                    `}
                                >
                                    {val.value}
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
}
