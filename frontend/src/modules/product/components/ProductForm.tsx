'use client';

import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { productService } from '../services/product.service';
import { AttributeBuilder } from './AttributeBuilder';
import { SkuMatrixTable } from './SkuMatrixTable';
import { CategoryPicker } from '@/modules/category';
import type { AttributeFormData, SkuFormData } from '../types/product.types';

export function ProductForm() {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    // Thông tin cơ bản
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [categoryId, setCategoryId] = useState<string>('');

    // State được quản lý bởi component con, nhưng "nâng lên" đây (Lifting State Up)
    const [attributes, setAttributes] = useState<AttributeFormData[]>([]);
    const [skus, setSkus] = useState<SkuFormData[]>([]);

    const handleSubmit = useCallback(
        async (e: React.FormEvent) => {
            e.preventDefault();
            setError('');

            // Validate trước khi gọi BE — categoryId bắt buộc theo Phase 8.11.
            if (!categoryId) {
                setError('Vui lòng chọn danh mục cho sản phẩm');
                return;
            }

            setLoading(true);

            try {
                const payload = {
                    name,
                    description,
                    categoryId,
                    attributes: attributes
                        .filter((a) => a.name.trim() && a.values.length > 0)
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
                        inventory: { totalStock: Number(s.stock) },
                    })),
                };

                await productService.create(payload);
                alert('Tạo sản phẩm thành công!');
                router.push('/products');
            } catch (err: unknown) {
                const error = err as { response?: { data?: { message?: string } }; message?: string };
                setError(error.response?.data?.message || error.message || 'Có lỗi xảy ra');
            } finally {
                setLoading(false);
            }
        },
        [name, description, categoryId, attributes, skus, router],
    );

    return (
        <div className="min-h-screen bg-gray-50 py-8 text-black">
            <div className="mx-auto max-w-4xl bg-white p-8 rounded-lg shadow-sm border border-gray-100">
                <h1 className="text-2xl font-bold mb-6">Thêm Sản Phẩm Mới</h1>

                {error && (
                    <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-md border border-red-100">{error}</div>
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
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1">Danh mục *</label>
                            <CategoryPicker
                                value={categoryId}
                                onChange={(id) => setCategoryId(id)}
                                placeholder="Chọn danh mục cho sản phẩm"
                            />
                        </div>
                    </section>

                    {/* PHÂN LOẠI HÀNG — Delegate cho AttributeBuilder */}
                    <AttributeBuilder attributes={attributes} onChange={setAttributes} />

                    {/* BẢNG SKU — Delegate cho SkuMatrixTable */}
                    <SkuMatrixTable attributes={attributes} skus={skus} onChange={setSkus} productName={name} />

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
