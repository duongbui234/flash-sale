'use client';

import { Store } from 'lucide-react';
import type { Cart } from '@/modules/cart';

interface OrderPreviewProps {
    cart: Cart;
}

const formatVND = (amount: number) =>
    new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(amount);

const SHIPPING_FEE_PER_SHOP = 30000;

export function OrderPreview({ cart }: OrderPreviewProps) {
    const selectedShops = cart.shops
        .map((shop) => ({
            ...shop,
            items: shop.items.filter((item) => item.isSelected),
        }))
        .filter((shop) => shop.items.length > 0);

    const subTotal = selectedShops.reduce(
        (sum, shop) =>
            sum + shop.items.reduce((s, item) => s + Number(item.lineTotal), 0),
        0,
    );
    const shippingFee = selectedShops.length * SHIPPING_FEE_PER_SHOP;
    const total = subTotal + shippingFee;

    return (
        <section className="border border-ink bg-card">
            <header className="border-b border-haze px-6 py-4">
                <p className="eyebrow">Tóm tắt đơn</p>
            </header>

            <div className="divide-y divide-haze-soft">
                {selectedShops.map((shop) => (
                    <div key={shop.shopId} className="px-6 py-4 space-y-3">
                        <div className="flex items-center gap-2.5">
                            <Store className="h-3.5 w-3.5 text-ash" strokeWidth={1.5} />
                            <span className="text-sm font-medium text-ink">{shop.shopName}</span>
                            <span className="ml-auto text-xs text-ash tabular">
                                {shop.items.length} sản phẩm
                            </span>
                        </div>
                        <ul className="space-y-1.5">
                            {shop.items.slice(0, 3).map((item) => {
                                const name =
                                    (item.skuInfo as { productName?: string })?.productName ??
                                    'Sản phẩm';
                                return (
                                    <li
                                        key={item.id}
                                        className="flex items-baseline justify-between text-xs text-ash"
                                    >
                                        <span className="truncate pr-3">
                                            {name} × {item.quantity}
                                        </span>
                                        <span className="tabular shrink-0 text-ink/80">
                                            {formatVND(Number(item.lineTotal))}
                                        </span>
                                    </li>
                                );
                            })}
                            {shop.items.length > 3 && (
                                <li className="text-[11px] text-ash">
                                    +{shop.items.length - 3} món khác
                                </li>
                            )}
                        </ul>
                    </div>
                ))}
            </div>

            <div className="border-t border-haze px-6 py-5 space-y-3 text-sm">
                <div className="flex items-baseline justify-between text-ash">
                    <span>Tạm tính</span>
                    <span className="tabular">{formatVND(subTotal)}</span>
                </div>
                <div className="flex items-baseline justify-between text-ash">
                    <span>Phí ship ({selectedShops.length} người bán)</span>
                    <span className="tabular">{formatVND(shippingFee)}</span>
                </div>
                <div className="rule" />
                <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium text-ink">Tổng cộng</span>
                    <span className="font-display tabular text-2xl text-ink">
                        {formatVND(total)}
                    </span>
                </div>
            </div>
        </section>
    );
}
