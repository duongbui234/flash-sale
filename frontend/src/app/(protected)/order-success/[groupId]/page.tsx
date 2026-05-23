'use client';

import { use } from 'react';
import Link from 'next/link';
import { Check, Store, ArrowUpRight, Package } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { useOrdersByGroup } from '@/modules/order';

interface PageProps {
    params: Promise<{ groupId: string }>;
}

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(Number(amount));

export default function OrderSuccessPage({ params }: PageProps) {
    const { groupId } = use(params);
    const { data: orders, isLoading } = useOrdersByGroup(groupId);

    const grandTotal = orders?.reduce((s, o) => s + Number(o.totalPrice), 0) ?? 0;

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="md" className="py-20 md:py-28 text-center">
                    <div className="mx-auto inline-flex h-16 w-16 items-center justify-center rounded-full bg-moss/15">
                        <Check className="h-7 w-7 text-moss" strokeWidth={2} />
                    </div>
                    <p className="eyebrow mt-8 text-moss">Đặt hàng thành công</p>
                    <h1 className="mt-4 font-display text-4xl md:text-6xl tracking-tight text-ink">
                        Cảm ơn bạn.
                    </h1>
                    <p className="mt-4 max-w-md mx-auto text-base leading-relaxed text-ash">
                        Đơn hàng đã được người bán tiếp nhận. Chúng tôi sẽ gửi mã vận đơn
                        qua email khi hàng được lấy.
                    </p>
                    <p className="mt-6 font-mono tabular text-xs text-ash">
                        Mã group: <span className="text-ink">{groupId.slice(0, 8).toUpperCase()}…</span>
                    </p>
                </Container>
            </section>

            <Container size="md" className="py-12 md:py-16">
                <div className="mb-8 flex items-end justify-between border-b border-haze pb-4">
                    <h2 className="eyebrow">Đơn của bạn</h2>
                    <span className="text-sm text-ash tabular">{orders?.length ?? 0} đơn</span>
                </div>

                {isLoading ? (
                    <div className="space-y-3">
                        {Array.from({ length: 2 }).map((_, i) => (
                            <div key={i} className="h-28 animate-pulse bg-haze-soft" />
                        ))}
                    </div>
                ) : (
                    <div className="space-y-3">
                        {orders?.map((order) => (
                            <article
                                key={order.id}
                                className="border border-haze bg-card px-5 py-5"
                            >
                                <div className="flex items-start justify-between gap-4">
                                    <div className="space-y-1.5 min-w-0">
                                        <p className="font-mono tabular text-xs text-ash">
                                            #{order.orderNumber}
                                        </p>
                                        <p className="flex items-center gap-2 font-display text-lg text-ink tracking-tight">
                                            <Store className="h-4 w-4 text-ash" strokeWidth={1.5} />
                                            {order.shopName}
                                        </p>
                                        <p className="text-xs uppercase tracking-[0.15em] text-ash">
                                            {order.status}
                                        </p>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <p className="font-display text-2xl text-ink tabular">
                                            {formatVND(order.totalPrice)}
                                        </p>
                                    </div>
                                </div>
                            </article>
                        ))}
                    </div>
                )}

                {grandTotal > 0 && (
                    <div className="mt-8 flex items-baseline justify-between border-t border-haze pt-6">
                        <span className="text-sm text-ash">Tổng đã thanh toán</span>
                        <span className="font-display tabular text-2xl text-ink">
                            {formatVND(grandTotal)}
                        </span>
                    </div>
                )}

                <div className="mt-10 grid gap-3 sm:grid-cols-2">
                    <Link
                        href={ROUTES.ORDERS.LIST}
                        className="group inline-flex items-center justify-between gap-2 border border-ink px-5 py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                    >
                        <span className="inline-flex items-center gap-2">
                            <Package className="h-4 w-4" />
                            Theo dõi đơn hàng
                        </span>
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                    <Link
                        href={ROUTES.PRODUCTS.LIST}
                        className="group inline-flex items-center justify-between gap-2 bg-ink px-5 py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                    >
                        <span>Tiếp tục mua sắm</span>
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                </div>
            </Container>
        </div>
    );
}
