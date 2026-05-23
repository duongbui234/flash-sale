'use client';

import { useRouter } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { ROUTES } from '@/config/routes';
import type { Cart } from '../types/cart.types';

interface CartSummaryProps {
    cart: Cart;
}

const formatVND = (amount: number) =>
    new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(amount);

/**
 * CartSummary — editorial chassis. Renders inline on desktop (sticky aside)
 * and floats at the bottom on mobile via a fixed bar.
 */
export function CartSummary({ cart }: CartSummaryProps) {
    const router = useRouter();

    const selectedItems = cart.shops.flatMap((shop) =>
        shop.items.filter((item) => item.isSelected),
    );
    const totalSelected = selectedItems.length;
    const subtotal = selectedItems.reduce((sum, item) => sum + Number(item.lineTotal), 0);
    const shippingEst = totalSelected > 0 ? 30_000 : 0;
    const canCheckout = totalSelected > 0;

    return (
        <>
            {/* Desktop / tablet — inline editorial card */}
            <aside className="hidden lg:block border border-ink bg-card p-7">
                <p className="eyebrow mb-5">Tóm tắt đơn</p>

                <dl className="space-y-3 text-sm">
                    <div className="flex items-baseline justify-between">
                        <dt className="text-ash">Sản phẩm đã chọn</dt>
                        <dd className="text-ink tabular">{totalSelected}</dd>
                    </div>
                    <div className="flex items-baseline justify-between">
                        <dt className="text-ash">Tạm tính</dt>
                        <dd className="text-ink tabular font-medium">
                            {formatVND(subtotal)}
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between">
                        <dt className="text-ash">Phí vận chuyển ước tính</dt>
                        <dd className="text-ink tabular">
                            {totalSelected > 0 ? formatVND(shippingEst) : '—'}
                        </dd>
                    </div>
                </dl>

                <div className="rule my-5" />

                <div className="flex items-baseline justify-between">
                    <span className="text-sm text-ash">Tổng tạm tính</span>
                    <span className="font-display tabular text-2xl text-ink">
                        {formatVND(subtotal + shippingEst)}
                    </span>
                </div>

                <button
                    type="button"
                    disabled={!canCheckout}
                    onClick={() => router.push(ROUTES.CHECKOUT.HOME)}
                    className="mt-6 group inline-flex w-full items-center justify-center gap-2 bg-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                    Tới thanh toán
                    <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>

                <p className="mt-4 text-[11px] text-ash leading-relaxed">
                    Mã giảm giá và phí vận chuyển chính xác sẽ hiển thị ở bước thanh toán.
                </p>
            </aside>

            {/* Mobile — fixed bottom bar */}
            <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-haze bg-bone/95 backdrop-blur">
                <div className="mx-auto flex max-w-screen-md items-center justify-between gap-4 px-4 py-3">
                    <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-[0.18em] text-ash">
                            {totalSelected} đã chọn
                        </p>
                        <p className="font-display text-xl text-ink tabular truncate">
                            {formatVND(subtotal)}
                        </p>
                    </div>
                    <button
                        type="button"
                        disabled={!canCheckout}
                        onClick={() => router.push(ROUTES.CHECKOUT.HOME)}
                        className="shrink-0 inline-flex items-center gap-2 bg-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone disabled:opacity-40"
                    >
                        Thanh toán
                        <ArrowUpRight className="h-4 w-4" />
                    </button>
                </div>
            </div>
        </>
    );
}
