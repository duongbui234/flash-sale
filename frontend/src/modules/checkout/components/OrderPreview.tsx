'use client';

import { Card } from '@/components/ui/card';
import { Store } from 'lucide-react';
import type { Cart } from '@/modules/cart';

interface OrderPreviewProps {
    cart: Cart;
}

const formatVND = (amount: number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount);

const SHIPPING_FEE_PER_SHOP = 30000; // Constant từ BE Phase 6

export function OrderPreview({ cart }: OrderPreviewProps) {
    const selectedShops = cart.shops
        .map((shop) => ({
            ...shop,
            items: shop.items.filter((item) => item.isSelected),
        }))
        .filter((shop) => shop.items.length > 0);

    const subTotal = selectedShops.reduce(
        (sum, shop) => sum + shop.items.reduce((s, item) => s + Number(item.lineTotal), 0),
        0,
    );
    const shippingFee = selectedShops.length * SHIPPING_FEE_PER_SHOP;
    const total = subTotal + shippingFee;

    return (
        <Card className="p-4 space-y-3">
            <h3 className="font-semibold text-sm">Đơn hàng ({selectedShops.length} shop)</h3>
            {selectedShops.map((shop) => (
                <div key={shop.shopId} className="border-t pt-2">
                    <div className="flex items-center gap-2 text-sm font-medium">
                        <Store className="h-3 w-3" />
                        {shop.shopName}
                    </div>
                    <div className="text-xs text-muted-foreground">{shop.items.length} sản phẩm</div>
                </div>
            ))}
            <div className="border-t pt-3 space-y-1 text-sm">
                <div className="flex justify-between text-muted-foreground">
                    <span>Tạm tính</span>
                    <span>{formatVND(subTotal)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                    <span>Phí ship ({selectedShops.length} shop)</span>
                    <span>{formatVND(shippingFee)}</span>
                </div>
                <div className="flex justify-between font-bold text-base text-primary pt-2 border-t">
                    <span>Tổng</span>
                    <span>{formatVND(total)}</span>
                </div>
            </div>
        </Card>
    );
}
