'use client';

import { Store } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent } from '@/components/ui/card';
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
        // Toggle từng item — version check đã có ở mutation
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
        <Card className="mb-3">
            <CardContent className="p-4">
                <div className="flex items-center gap-2 pb-3 border-b">
                    <Checkbox
                        checked={allSelected}
                        onCheckedChange={handleToggleAll}
                        data-state={someSelected ? 'indeterminate' : undefined}
                    />
                    <Store className="h-4 w-4 text-muted-foreground" />
                    <span className="font-medium text-sm">{shop.shopName}</span>
                </div>

                <div className="mt-1">
                    {shop.items.map((item) => (
                        <CartItemRow key={item.id} item={item} />
                    ))}
                </div>
            </CardContent>
        </Card>
    );
}
