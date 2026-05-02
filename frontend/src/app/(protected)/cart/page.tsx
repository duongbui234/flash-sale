'use client';

import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/config/routes';
import { useCartQuery, CartShopCard, CartSummary } from '@/modules/cart';

export default function CartPage() {
    const { data: cart, isLoading, error } = useCartQuery();

    if (isLoading) {
        return (
            <div className="max-w-[600px] mx-auto p-4 space-y-3">
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-32 w-full" />
            </div>
        );
    }

    if (error) {
        return (
            <div className="max-w-[600px] mx-auto p-4 text-center">
                <p className="text-destructive">Không thể tải giỏ hàng</p>
                <Button onClick={() => window.location.reload()} className="mt-3">
                    Thử lại
                </Button>
            </div>
        );
    }

    const isEmpty = !cart || cart.shops.length === 0;

    if (isEmpty) {
        return (
            <div className="max-w-[600px] mx-auto p-8 text-center">
                <ShoppingCart className="h-16 w-16 mx-auto text-muted-foreground mb-4" />
                <h2 className="text-xl font-semibold mb-2">Giỏ hàng trống</h2>
                <p className="text-muted-foreground mb-6">Bạn chưa có sản phẩm nào trong giỏ hàng</p>
                <Button>
                    <Link href={ROUTES.PRODUCTS.LIST}>Khám phá sản phẩm</Link>
                </Button>
            </div>
        );
    }

    return (
        <div className="max-w-[600px] mx-auto p-4 pb-32">
            <h1 className="text-xl font-bold mb-4">Giỏ hàng</h1>
            {cart.shops.map((shop) => (
                <CartShopCard key={shop.shopId} shop={shop} />
            ))}
            <CartSummary cart={cart} />
        </div>
    );
}
