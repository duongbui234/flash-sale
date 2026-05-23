'use client';

import { Store } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { CartItemRow } from './CartItemRow';
import { useToggleSelectMutation } from '../hooks/useCartMutations';
import type { CartShop } from '../types/cart.types';

interface CartShopCardProps {
    shop: CartShop;
}

export function CartShopCard({ shop }: CartShopCardProps) {
    const toggleSelect = useToggleSelectMutation();
    const allSelected = shop.items.every((i) => i.isSelected);
    const someSelected = shop.items.some((i) => i.isSelected) && !allSelected;

    const handleToggleAll = (checked: boolean) => {
        shop.items.forEach((item) => {
            if (item.isSelected !== checked) {
                toggleSelect.mutate({
                    itemId: item.id,
                    isSelected: checked,
                    expectedVersion: item.version,
                });
            }
        });
    };

    return (
        <article className="border border-haze bg-card">
            <div className="flex items-center gap-3 border-b border-haze px-5 py-4">
                <Checkbox
                    checked={allSelected}
                    onCheckedChange={handleToggleAll}
                    data-state={someSelected ? 'indeterminate' : undefined}
                />
                <Store className="h-4 w-4 text-ash" strokeWidth={1.5} />
                <span className="font-display text-base text-ink tracking-tight">
                    {shop.shopName}
                </span>
            </div>
            <div>
                {shop.items.map((item, idx) => (
                    <div
                        key={item.id}
                        className={
                            idx !== shop.items.length - 1
                                ? 'border-b border-haze-soft'
                                : undefined
                        }
                    >
                        <CartItemRow item={item} />
                    </div>
                ))}
            </div>
        </article>
    );
}
