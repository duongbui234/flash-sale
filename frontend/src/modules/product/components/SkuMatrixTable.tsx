import { useEffect, useCallback } from 'react';
import type { AttributeFormData, SkuFormData } from '../types/product.types';

interface SkuMatrixTableProps {
    attributes: AttributeFormData[];
    skus: SkuFormData[];
    onChange: (skus: SkuFormData[]) => void;
    productName: string;
}

// Helper: Tính tích Đề-các (Cartesian Product)
function cartesianProduct(attrs: AttributeFormData[]): Record<string, string>[] {
    const validAttrs = attrs.filter((a) => a.name.trim() && a.values.length > 0);
    if (validAttrs.length === 0) return [{}];

    return validAttrs.reduce<Record<string, string>[]>(
        (acc, curr) => {
            const temp: Record<string, string>[] = [];
            acc.forEach((accObj) => {
                curr.values.forEach((val) => {
                    temp.push({ ...accObj, [curr.name]: val });
                });
            });
            return temp;
        },
        [{}],
    );
}

// Helper: Loại bỏ dấu tiếng Việt
function toSlug(str: string): string {
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9 ]/g, '')
        .trim()
        .replace(/\s+/g, '_')
        .toUpperCase();
}

export function SkuMatrixTable({ attributes, skus, onChange, productName }: SkuMatrixTableProps) {
    // Tự động sinh lại danh sách SKU khi attributes thay đổi
    useEffect(() => {
        const combinations = cartesianProduct(attributes);

        const newSkus: SkuFormData[] = combinations.map((attrSet) => {
            // Giữ lại data user đã nhập nếu tổ hợp trùng khớp
            const existing = skus.find((s) => {
                const keys = Object.keys(attrSet);
                return (
                    keys.length === Object.keys(s.attributes).length &&
                    keys.every((k) => s.attributes[k] === attrSet[k])
                );
            });

            if (existing) return existing;

            return {
                frontendId: crypto.randomUUID(),
                sku: '',
                price: '',
                originalPrice: '',
                stock: '',
                attributes: attrSet,
            };
        });

        onChange(newSkus);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attributes]);

    const updateSku = (index: number, field: keyof SkuFormData, value: string) => {
        const updated = [...skus];
        updated[index] = { ...updated[index], [field]: value };
        onChange(updated);
    };

    const autoGenerateSkuCodes = useCallback(() => {
        if (!productName) {
            alert('Vui lòng nhập Tên sản phẩm trước!');
            return;
        }
        const prefix = toSlug(productName).substring(0, 10);

        const updated = skus.map((sku) => {
            if (Object.keys(sku.attributes).length === 0) return { ...sku, sku: prefix };
            const suffix = Object.values(sku.attributes)
                .map((v) => toSlug(v))
                .join('_');
            return { ...sku, sku: `${prefix}_${suffix}`.replace(/_+/g, '_') };
        });
        onChange(updated);
    }, [skus, productName, onChange]);

    const validAttrs = attributes.filter((a) => a.name.trim() && a.values.length > 0);

    return (
        <section className="space-y-4">
            <div className="flex justify-between items-center border-b pb-2">
                <h2 className="text-lg font-semibold">Danh sách biến thể (SKU)</h2>
                <button
                    type="button"
                    onClick={autoGenerateSkuCodes}
                    className="text-sm px-3 py-1 bg-gray-100 hover:bg-gray-200 border border-gray-300 text-gray-700 rounded-sm font-medium transition"
                >
                    ⚡ Tạo tự động mã SKU
                </button>
            </div>

            <div className="overflow-x-auto border border-gray-200 rounded-md">
                <table className="w-full text-left border-collapse text-sm">
                    <thead className="bg-gray-100 text-gray-700">
                        <tr>
                            {validAttrs.map((attr, i) => (
                                <th key={i} className="py-2 px-3 border-b">
                                    {attr.name}
                                </th>
                            ))}
                            <th className="py-2 px-3 border-b w-[200px]">SKU Code</th>
                            <th className="py-2 px-3 border-b w-32">Giá bán *</th>
                            <th className="py-2 px-3 border-b w-32">Giá gốc</th>
                            <th className="py-2 px-3 border-b w-24">Tồn kho *</th>
                        </tr>
                    </thead>
                    <tbody>
                        {skus.map((sku, idx) => (
                            <tr key={sku.frontendId} className="border-b last:border-0 hover:bg-gray-50">
                                {Object.entries(sku.attributes).map(([, value], i) => (
                                    <td key={i} className="py-2 px-3 border-r min-w-[100px] text-gray-700">
                                        {value}
                                    </td>
                                ))}
                                <td className="py-2 px-2 border-r">
                                    <input
                                        type="text"
                                        value={sku.sku}
                                        onChange={(e) => updateSku(idx, 'sku', e.target.value)}
                                        className="w-full border border-gray-300 rounded px-2 py-1 outline-none focus:border-red-500 font-mono text-xs"
                                        placeholder="Ví dụ: AO_DO_XL"
                                    />
                                </td>
                                <td className="py-2 px-2 border-r">
                                    <input
                                        required
                                        type="number"
                                        min="0"
                                        value={sku.price}
                                        onChange={(e) => updateSku(idx, 'price', e.target.value)}
                                        className="w-full border border-gray-300 rounded px-2 py-1 outline-none focus:border-red-500"
                                    />
                                </td>
                                <td className="py-2 px-2 border-r">
                                    <input
                                        type="number"
                                        min="0"
                                        value={sku.originalPrice}
                                        onChange={(e) => updateSku(idx, 'originalPrice', e.target.value)}
                                        className="w-full border border-gray-300 rounded px-2 py-1 outline-none focus:border-red-500"
                                    />
                                </td>
                                <td className="py-2 px-2">
                                    <input
                                        required
                                        type="number"
                                        min="0"
                                        value={sku.stock}
                                        onChange={(e) => updateSku(idx, 'stock', e.target.value)}
                                        className="w-full border border-gray-300 rounded px-2 py-1 outline-none focus:border-red-500"
                                    />
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
