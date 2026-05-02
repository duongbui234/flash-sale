'use client';

import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ROUTES } from '@/config/routes';
import { useCartQuery } from '../hooks/useCartQuery';

export function CartBadge() {
    const { data: cart } = useCartQuery();
    const totalItems = cart?.shops.reduce((sum, shop) => sum + shop.items.length, 0) ?? 0;

    return (
        <Link href={ROUTES.CART} className="relative inline-flex p-2">
            <ShoppingCart className="h-5 w-5" />
            {totalItems > 0 && (
                <Badge
                    variant="destructive"
                    className="absolute -top-1 -right-1 h-5 min-w-[20px] px-1 text-xs justify-center"
                >
                    {totalItems > 99 ? '99+' : totalItems}
                </Badge>
            )}
        </Link>
    );
}
