'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { productService } from '@/features/product/product.service';

interface Attribute {
    name: string;
    values: string[];
}

interface SkuForm {
    attributes: Record<string, string>;
    sku: string;
    price: number;
    originalPrice: number;
    stock: number;
}

export default function CreateProductPage() {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    // Thông tin cơ bản
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');

    // Thuộc tính (Màu, Size...)
    const [attributes, setAttributes] = useState<Attribute[]>([]);
    
    // Custom SKUs input
    const [skus, setSkus] = useState<SkuForm[]>([]);

    // Thêm một nhóm thuộc tính mới (vd: Nhóm "Màu Sắc")
    const addAttributeGroup = () => {
        setAttributes([...attributes, { name: '', values: [] }]);
    };

    const updateAttributeName = (index: number, newName: string) => {
        const newAttrs = [...attributes];
        newAttrs[index].name = newName;
        setAttributes(newAttrs);
    };

    const addAttributeValue = (attrIndex: number, value: string) => {
        if (!value.trim()) return;
        const newAttrs = [...attributes];
        if (!newAttrs[attrIndex].values.includes(value.trim())) {
            newAttrs[attrIndex].values.push(value.trim());
            setAttributes(newAttrs);
        }
    };

    const removeAttributeValue = (attrIndex: number, valueIndex: number) => {
        const newAttrs = [...attributes];
        newAttrs[attrIndex].values.splice(valueIndex, 1);
        setAttributes(newAttrs);
    };

    const removeAttributeGroup = (index: number) => {
        const newAttrs = [...attributes];
        newAttrs.splice(index, 1);
        setAttributes(newAttrs);
    };

    // Tự động sinh danh sách SKU mỗi khi Attributes thay đổi
    useEffect(() => {
        const validAttrs = attributes.filter((a) => a.name.trim() && a.values.length > 0);

        if (validAttrs.length === 0) {
            // Trường hợp không có phân loại: 1 SKU mặc định
            setSkus((prev) => {
                if (prev.length === 1 && Object.keys(prev[0].attributes).length === 0) return prev;
                return [{ attributes: {}, sku: '', price: 0, originalPrice: 0, stock: 0 }];
            });
            return;
        }

        // Tính Cartesian Product (Tích Đề-các) để tạo mọi tổ hợp
        const cartesian = validAttrs.reduce<Record<string, string>[]>((acc, curr) => {
            const temp: Record<string, string>[] = [];
            acc.forEach((accObj) => {
                curr.values.forEach((val) => {
                    temp.push({ ...accObj, [curr.name]: val });
                });
            });
            return temp;
        }, [{}]);

        // Merge với state cũ để không mất dữ liệu user đã nhập (giá, kho)
        const newSkus = cartesian.map((attrSet) => {
            // Tìm xem tổ hợp này đã có trong state SKUs cũ chưa
            const existingSku = skus.find((s) => {
                const isMatch = Object.keys(attrSet).every((k) => s.attributes[k] === attrSet[k]);
                return isMatch && Object.keys(s.attributes).length === Object.keys(attrSet).length;
            });

            if (existingSku) return existingSku; // Giữ nguyên data đã nhập
            return { attributes: attrSet, sku: '', price: 0, originalPrice: 0, stock: 0 }; // Tạo mới
        });

        setSkus(newSkus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attributes]); // Chỉ phụ thuộc vào attributes

    const updateSku = (index: number, field: keyof SkuForm, value: string | number) => {
        const newSkus = [...skus];
        newSkus[index] = { ...newSkus[index], [field]: value };
        setSkus(newSkus);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        try {
            // 1. Chuẩn bị payload khớp với CreateProductDto trên backend
            const payload = {
                name,
                description,
                attributes: attributes
                    .filter(a => a.name.trim() && a.values.length > 0)
                    .map((attr, attrIdx) => ({
                    name: attr.name,
                    position: attrIdx,
                    values: attr.values.map((val, valIdx) => ({
                        value: val,
                        position: valIdx,
                    })),
                })),
                skus: skus.map((s, idx) => ({
                    sku: s.sku || `SKU-AUTO-${Date.now()}-${idx}`,
                    price: Number(s.price),
                    originalPrice: Number(s.originalPrice),
                    attributes: s.attributes,
                    status: 1,
                    inventory: {
                        totalStock: Number(s.stock),
                    },
                })),
            };

            await productService.create(payload);
            alert('Tạo sản phẩm thành công!');
            router.push('/products'); // Tạm redirect về trang danh sách
        } catch (err: any) {
            setError(err.response?.data?.message || err.message || 'Có lỗi xảy ra');
        } finally {
            setLoading(false);
        }
    };

    const autoGenerateSkuCodes = () => {
        if (!name) {
            alert('Vui lòng nhập Tên sản phẩm trước khi tạo tự động mã SKU!');
            return;
        }

        // Helper: Loại bỏ dấu tiếng Việt, viết hoa, loại bỏ ký tự đặc biệt
        const toSlug = (str: string) => 
            str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9 ]/g, "").trim().replace(/\s+/g, "_").toUpperCase();

        const namePrefix = toSlug(name).substring(0, 10); // Lấy 10 ký tự đầu của tên làm prefix

        const newSkus = skus.map((sku, index) => {
            // Nếu sku.attributes rỗng (sản phẩm không phân loại)
            if (Object.keys(sku.attributes).length === 0) {
                return { ...sku, sku: `${namePrefix}` };
            }

            // Có phân loại: TênSP_Màu_Size
            const attrSuffix = Object.values(sku.attributes).map(v => toSlug(v)).join('_');
            const generatedSku = `${namePrefix}_${attrSuffix}`.replace(/_+/g, '_');
            
            return { ...sku, sku: generatedSku };
        });

        setSkus(newSkus);
    };

    return (
        <div className="min-h-screen bg-gray-50 py-8 text-black">
            <div className="mx-auto max-w-4xl bg-white p-8 rounded-lg shadow-sm border border-gray-100">
                <h1 className="text-2xl font-bold mb-6">Thêm Sản Phẩm Mới</h1>

                {error && (
                    <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-md border border-red-100">
                        {Array.isArray(error) ? error.join(', ') : error}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-8">
                    {/* THÔNG TIN CƠ BẢN */}
                    <section className="space-y-4">
                        <h2 className="text-lg font-semibold border-b pb-2">Thông tin cơ bản</h2>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">Tên sản phẩm *</label>
                            <input
                                required
                                type="text"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                className="w-full border border-gray-300 rounded-md px-4 py-2 focus:border-red-500 focus:outline-none"
                                placeholder="Ví dụ: Áo thun nam cotton"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">Mô tả sản phẩm</label>
                            <textarea
                                rows={4}
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="w-full border border-gray-300 rounded-md px-4 py-2 focus:border-red-500 focus:outline-none"
                                placeholder="Mô tả chi tiết..."
                            />
                        </div>
                    </section>

                    {/* PHÂN LOẠI HÀNG (ATTRIBUTES) */}
                    <section className="space-y-4">
                        <div className="flex justify-between items-center border-b pb-2">
                            <h2 className="text-lg font-semibold">Phân loại hàng</h2>
                            <button
                                type="button"
                                onClick={addAttributeGroup}
                                disabled={attributes.length >= 2} // Tạm giới hạn 2 nhóm (Shopee cũng thường max 2)
                                className="text-sm text-red-600 hover:text-red-700 font-medium disabled:opacity-50"
                            >
                                + Thêm nhóm phân loại
                            </button>
                        </div>

                        {attributes.map((attr, attrIdx) => (
                            <div key={attrIdx} className="p-4 border border-dashed border-gray-300 rounded-md bg-gray-50 relative">
                                <button
                                    type="button"
                                    onClick={() => removeAttributeGroup(attrIdx)}
                                    className="absolute top-2 right-2 text-gray-400 hover:text-red-500"
                                >
                                    ✕
                                </button>
                                
                                <div className="mb-4">
                                    <label className="block text-sm font-medium text-gray-700 mb-1">
                                        Tên nhóm phân loại {attrIdx + 1}
                                    </label>
                                    <input
                                        type="text"
                                        value={attr.name}
                                        onChange={(e) => updateAttributeName(attrIdx, e.target.value)}
                                        className="w-1/2 border border-gray-300 rounded-md px-3 py-1.5 focus:border-red-500 focus:outline-none"
                                        placeholder="Ví dụ: Màu sắc, Kích cỡ..."
                                    />
                                </div>

                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">Các tùy chọn</label>
                                    <div className="flex flex-wrap gap-2 mb-2">
                                        {attr.values.map((val, valIdx) => (
                                            <div key={valIdx} className="flex items-center bg-white border border-gray-300 rounded-sm overflow-hidden">
                                                <span className="px-3 py-1.5 text-sm">{val}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => removeAttributeValue(attrIdx, valIdx)}
                                                    className="px-2 py-1.5 hover:bg-red-50 text-gray-500 hover:text-red-500 border-l"
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                    <input
                                        type="text"
                                        placeholder="Nhập và ấn Enter để thêm..."
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                addAttributeValue(attrIdx, e.currentTarget.value);
                                                e.currentTarget.value = '';
                                            }
                                        }}
                                        className="w-1/2 border border-gray-300 rounded-md px-3 py-1.5 focus:border-red-500 focus:outline-none text-sm"
                                    />
                                </div>
                            </div>
                        ))}
                    </section>

                    {/* DANH SÁCH SKU (BIẾN THỂ) */}
                    <section className="space-y-4">
                        <div className="flex justify-between items-center border-b pb-2">
                            <h2 className="text-lg font-semibold">Danh sách biến thể (SKU)</h2>
                            <button
                                type="button"
                                onClick={autoGenerateSkuCodes}
                                title="Tự động tạo mã SKU dựa trên Tên sản phẩm và Thuộc tính"
                                className="text-sm px-3 py-1 bg-gray-100 hover:bg-gray-200 border border-gray-300 text-gray-700 rounded-sm font-medium transition"
                            >
                                ⚡ Tạo tự động mã SKU
                            </button>
                        </div>
                        
                        <div className="overflow-x-auto border border-gray-200 rounded-md">
                            <table className="w-full text-left border-collapse text-sm">
                                <thead className="bg-gray-100 text-gray-700">
                                    <tr>
                                        {attributes.filter(a => a.name.trim() && a.values.length > 0).map((attr, i) => (
                                            <th key={i} className="py-2 px-3 border-b">{attr.name}</th>
                                        ))}
                                        <th className="py-2 px-3 border-b w-[200px]">SKU Code</th>
                                        <th className="py-2 px-3 border-b w-32">Giá bán *</th>
                                        <th className="py-2 px-3 border-b w-32">Giá gốc</th>
                                        <th className="py-2 px-3 border-b w-24">Tồn kho *</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {skus.map((sku, idx) => (
                                        <tr key={idx} className="border-b last:border-0 hover:bg-gray-50">
                                            {/* Cột hiển thị giá trị phân loại (Đỏ, Size L...) */}
                                            {Object.entries(sku.attributes).map(([key, value], i) => (
                                                <td key={i} className="py-2 px-3 border-r min-w-[100px] text-gray-700">
                                                    {value}
                                                </td>
                                            ))}
                                            
                                            {/* Cột nhập liệu SKU */}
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
                                                    value={sku.price || ''}
                                                    onChange={(e) => updateSku(idx, 'price', e.target.value)}
                                                    className="w-full border border-gray-300 rounded px-2 py-1 outline-none focus:border-red-500"
                                                />
                                            </td>
                                            <td className="py-2 px-2 border-r">
                                                <input
                                                    type="number"
                                                    min="0"
                                                    value={sku.originalPrice || ''}
                                                    onChange={(e) => updateSku(idx, 'originalPrice', e.target.value)}
                                                    className="w-full border border-gray-300 rounded px-2 py-1 outline-none focus:border-red-500"
                                                />
                                            </td>
                                            <td className="py-2 px-2">
                                                <input
                                                    required
                                                    type="number"
                                                    min="0"
                                                    value={sku.stock || ''}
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

                    <div className="pt-6 flex justify-end gap-4 border-t">
                        <button
                            type="button"
                            onClick={() => router.back()}
                            className="px-6 py-2 rounded-sm border border-gray-300 text-gray-700 hover:bg-gray-50 font-medium"
                        >
                            Hủy
                        </button>
                        <button
                            type="submit"
                            disabled={loading || skus.length === 0}
                            className="px-6 py-2 rounded-sm bg-red-600 text-white hover:bg-red-700 font-medium disabled:opacity-50"
                        >
                            {loading ? 'Đang lưu...' : 'Lưu Sản Phẩm'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
