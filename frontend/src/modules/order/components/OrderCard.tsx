import Link from 'next/link';
import Image from 'next/image';
import { ArrowUpRight, Store } from 'lucide-react';
import { OrderStatusBadge } from './OrderStatusBadge';
import type { OrderListItem } from '../types/order.types';

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(Number(amount));

interface Props {
    order: OrderListItem;
    href: string;
}

/** Editorial card hiển thị tóm tắt 1 đơn — dùng cho buyer list + seller list. */
export function OrderCard({ order, href }: Props) {
    return (
        <Link
            href={href}
            className="group block border border-haze bg-card hover:border-ink/40 transition-colors"
        >
            <div className="flex items-center justify-between border-b border-haze-soft px-5 py-3.5">
                <div className="flex items-center gap-2.5 min-w-0">
                    <Store className="h-3.5 w-3.5 text-ash shrink-0" strokeWidth={1.5} />
                    <span className="font-display text-base text-ink tracking-tight truncate">
                        {order.shopName}
                    </span>
                </div>
                <OrderStatusBadge status={order.status} size="sm" />
            </div>

            <div className="flex items-center gap-5 px-5 py-5">
                {order.items && order.items.length > 0 && (
                    <div className="flex -space-x-2 shrink-0">
                        {order.items.slice(0, 4).map((item, idx) =>
                            item.productImg ? (
                                <Image
                                    key={item.id}
                                    src={item.productImg}
                                    alt=""
                                    width={56}
                                    height={56}
                                    className="rounded-sm object-cover border-2 border-card"
                                    style={{ zIndex: 10 - idx }}
                                />
                            ) : (
                                <div
                                    key={item.id}
                                    className="h-14 w-14 rounded-sm bg-haze-soft border-2 border-card"
                                    style={{ zIndex: 10 - idx }}
                                />
                            ),
                        )}
                        {order.items.length > 4 && (
                            <div className="h-14 w-14 rounded-sm bg-bone border-2 border-card flex items-center justify-center text-xs text-ash tabular">
                                +{order.items.length - 4}
                            </div>
                        )}
                    </div>
                )}

                <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <span className="font-mono tabular text-[11px] text-ash">
                        #{order.orderNumber}
                    </span>
                    <span className="font-display tabular text-xl text-ink">
                        {formatVND(order.totalPrice)}
                    </span>
                </div>

                <ArrowUpRight className="h-4 w-4 text-ash group-hover:text-ink transition-colors shrink-0" />
            </div>
        </Link>
    );
}
