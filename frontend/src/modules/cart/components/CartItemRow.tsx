'use client';

import Image from 'next/image';
import { Trash2, Minus, Plus } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import {
    useUpdateQuantityMutation,
    useToggleSelectMutation,
    useRemoveCartItemMutation,
} from '../hooks/useCartMutations';
import type { CartItem } from '../types/cart.types';

interface CartItemRowProps {
    item: CartItem;
}

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount));

const formatSkuInfo = (info: Record<string, unknown> | null): string => {
    if (!info) return '';
    return Object.entries(info)
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
};

export function CartItemRow({ item }: CartItemRowProps) {
    const updateQty = useUpdateQuantityMutation();
    const toggleSelect = useToggleSelectMutation();
    const removeItem = useRemoveCartItemMutation();

    const handleSelectChange = (checked: boolean) => {
        toggleSelect.mutate({
            itemId: item.id,
            isSelected: checked,
            expectedVersion: item.version,
        });
    };

    const handleQtyChange = (delta: number) => {
        const newQty = Math.max(1, item.quantity + delta);
        if (newQty === item.quantity) return;
        updateQty.mutate({
            itemId: item.id,
            quantity: newQty,
            expectedVersion: item.version,
        });
    };

    return (
        <div className="flex gap-3 py-3 border-b last:border-b-0">
            <Checkbox
                checked={item.isSelected}
                onCheckedChange={handleSelectChange}
                className="mt-1"
                disabled={toggleSelect.isPending}
            />

            <div className="w-16 h-16 bg-muted rounded flex-shrink-0 overflow-hidden">
                {item.productImg ? (
                    <Image
                        src={item.productImg}
                        alt=""
                        width={64}
                        height={64}
                        className="object-cover w-full h-full"
                    />
                ) : (
                    <div className="w-full h-full bg-muted" />
                )}
            </div>

            <div className="flex-1 min-w-0">
                <div className="text-sm font-medium line-clamp-2">
                    {(item.skuInfo as { productName?: string })?.productName ?? 'Sản phẩm'}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                    {formatSkuInfo(item.skuInfo)}
                </div>
                <div className="text-sm font-semibold text-primary mt-1">
                    {formatVND(item.price)}
                </div>

                <div className="flex items-center justify-between mt-2">
                    <div className="flex items-center border rounded">
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleQtyChange(-1)}
                            disabled={item.quantity <= 1 || updateQty.isPending}
                        >
                            <Minus className="h-3 w-3" />
                        </Button>
                        <span className="px-3 text-sm font-medium min-w-[32px] text-center">
                            {item.quantity}
                        </span>
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleQtyChange(1)}
                            disabled={updateQty.isPending}
                        >
                            <Plus className="h-3 w-3" />
                        </Button>
                    </div>

                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive"
                        onClick={() => removeItem.mutate(item.id)}
                        disabled={removeItem.isPending}
                    >
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>
        </div>
    );
}
