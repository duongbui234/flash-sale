'use client';

import Image from 'next/image';
import { Trash2, Minus, Plus } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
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
    new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(Number(amount));

const formatSkuInfo = (info: Record<string, unknown> | null): string => {
    if (!info) return '';
    return Object.entries(info)
        .filter(([k]) => k !== 'productName')
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');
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

    const productName = (item.skuInfo as { productName?: string })?.productName ?? 'Sản phẩm';

    return (
        <div className="flex gap-4 px-5 py-5">
            <Checkbox
                checked={item.isSelected}
                onCheckedChange={handleSelectChange}
                className="mt-1 shrink-0"
                disabled={toggleSelect.isPending}
            />

            <div className="relative h-20 w-20 sm:h-24 sm:w-24 shrink-0 overflow-hidden border border-haze bg-haze-soft">
                {item.productImg ? (
                    <Image
                        src={item.productImg}
                        alt={productName}
                        fill
                        sizes="(max-width: 640px) 80px, 96px"
                        className="object-cover"
                    />
                ) : (
                    <span className="absolute inset-0 flex items-center justify-center font-display text-4xl text-ink/15">
                        {productName[0]?.toUpperCase() ?? '·'}
                    </span>
                )}
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-1">
                <p className="text-[15px] font-medium text-ink line-clamp-2 leading-tight">
                    {productName}
                </p>
                {formatSkuInfo(item.skuInfo) && (
                    <p className="text-xs text-ash">{formatSkuInfo(item.skuInfo)}</p>
                )}
                <p className="mt-1 font-mono tabular text-base font-medium text-ink">
                    {formatVND(item.price)}
                </p>

                <div className="mt-auto pt-3 flex items-center justify-between">
                    <div className="inline-flex items-stretch border border-haze">
                        <button
                            type="button"
                            className="inline-flex h-8 w-8 items-center justify-center text-ink hover:bg-haze-soft disabled:opacity-30"
                            onClick={() => handleQtyChange(-1)}
                            disabled={item.quantity <= 1 || updateQty.isPending}
                            aria-label="Giảm"
                        >
                            <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="inline-flex min-w-[44px] items-center justify-center border-x border-haze text-sm font-medium text-ink tabular">
                            {item.quantity}
                        </span>
                        <button
                            type="button"
                            className="inline-flex h-8 w-8 items-center justify-center text-ink hover:bg-haze-soft disabled:opacity-30"
                            onClick={() => handleQtyChange(1)}
                            disabled={updateQty.isPending}
                            aria-label="Tăng"
                        >
                            <Plus className="h-3.5 w-3.5" />
                        </button>
                    </div>
                    <button
                        type="button"
                        className="inline-flex h-8 w-8 items-center justify-center text-ash hover:text-rust transition-colors"
                        onClick={() => removeItem.mutate(item.id)}
                        disabled={removeItem.isPending}
                        aria-label="Xoá khỏi giỏ"
                    >
                        <Trash2 className="h-4 w-4" />
                    </button>
                </div>
            </div>
        </div>
    );
}
