'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Trash2 } from 'lucide-react';
import { addItemSchema, type AddItemFormValues } from '../schemas/create-campaign.schema';
import type { FlashSaleItem } from '../types/flash-sale.types';

// ============================================================================
// AdminItemPicker — admin nhập SKU + giá flash + stock allocate.
// Phase 9 v1: nhập tay skuId (UUID). Tương lai có thể tích hợp SKU search.
// ============================================================================

interface AdminItemPickerProps {
    existingItems: FlashSaleItem[];
    onAdd: (input: AddItemFormValues) => Promise<void> | void;
    onRemove: (itemId: string) => Promise<void> | void;
    canEdit: boolean;
}

export function AdminItemPicker({ existingItems, onAdd, onRemove, canEdit }: AdminItemPickerProps) {
    const [skuId, setSkuId] = useState('');
    const [flashSalePrice, setFlashSalePrice] = useState('');
    const [allocatedStock, setAllocatedStock] = useState<number | ''>('');
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const reset = () => {
        setSkuId('');
        setFlashSalePrice('');
        setAllocatedStock('');
        setError(null);
    };

    const handleAdd = async () => {
        const parsed = addItemSchema.safeParse({
            skuId,
            flashSalePrice,
            allocatedStock: typeof allocatedStock === 'string' ? Number(allocatedStock) : allocatedStock,
        });
        if (!parsed.success) {
            setError(parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ');
            return;
        }
        setError(null);
        setSubmitting(true);
        try {
            await onAdd(parsed.data);
            reset();
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-4">
                <h3 className="mb-3 text-sm font-semibold">Thêm sản phẩm vào campaign</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                        <Label htmlFor="add-sku">SKU ID (UUID)</Label>
                        <Input
                            id="add-sku"
                            value={skuId}
                            onChange={(e) => setSkuId(e.target.value)}
                            placeholder="0192xxxx-..."
                            disabled={!canEdit}
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="add-price">Giá Flash (VND)</Label>
                        <Input
                            id="add-price"
                            value={flashSalePrice}
                            onChange={(e) => setFlashSalePrice(e.target.value)}
                            placeholder="99000"
                            disabled={!canEdit}
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="add-stock">Số lượng</Label>
                        <Input
                            id="add-stock"
                            type="number"
                            min={1}
                            value={allocatedStock}
                            onChange={(e) => setAllocatedStock(e.target.value === '' ? '' : Number(e.target.value))}
                            placeholder="100"
                            disabled={!canEdit}
                        />
                    </div>
                </div>
                {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
                <div className="mt-3">
                    <Button onClick={handleAdd} disabled={!canEdit || submitting} size="sm">
                        {submitting ? 'Đang thêm...' : 'Thêm item'}
                    </Button>
                </div>
            </div>

            {existingItems.length > 0 && (
                <div className="rounded-md border">
                    <table className="w-full text-sm">
                        <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                            <tr>
                                <th className="p-2">SKU</th>
                                <th className="p-2">Giá Flash</th>
                                <th className="p-2">Phân bổ</th>
                                <th className="p-2">Đã bán</th>
                                <th className="p-2 text-right">Hành động</th>
                            </tr>
                        </thead>
                        <tbody>
                            {existingItems.map((item) => (
                                <tr key={item.id} className="border-b last:border-b-0">
                                    <td className="p-2 font-mono text-xs">{item.skuId}</td>
                                    <td className="p-2">{Number(item.flashSalePrice).toLocaleString('vi-VN')}đ</td>
                                    <td className="p-2">{item.allocatedStock}</td>
                                    <td className="p-2">{item.soldCount}</td>
                                    <td className="p-2 text-right">
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => onRemove(item.id)}
                                            disabled={!canEdit}
                                            className="text-destructive hover:text-destructive"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
