'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import type { Cart } from '../types/cart.types';

interface CartSummaryProps {
    cart: Cart;
}

const formatVND = (amount: number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount);

export function CartSummary({ cart }: CartSummaryProps) {
    const router = useRouter();

    const selectedItems = cart.shops.flatMap((shop) =>
        shop.items.filter((item) => item.isSelected),
    );
    const totalSelected = selectedItems.length;
    const subtotal = selectedItems.reduce((sum, item) => sum + Number(item.lineTotal), 0);
    const canCheckout = totalSelected > 0;

    return (
        <div className="fixed bottom-0 left-0 right-0 bg-background border-t shadow-lg z-50">
            <div className="max-w-[600px] mx-auto p-4 flex items-center justify-between gap-3">
                <div className="flex-1 min-w-0">
                    <div className="text-xs text-muted-foreground">
                        Đã chọn {totalSelected} sản phẩm
                    </div>
                    <div className="text-lg font-bold text-primary truncate">
                        {formatVND(subtotal)}
                    </div>
                </div>
                <Button
                    size="lg"
                    disabled={!canCheckout}
                    onClick={() => router.push(ROUTES.CHECKOUT.HOME)}
                >
                    Đặt hàng
                </Button>
            </div>
        </div>
    );
}
