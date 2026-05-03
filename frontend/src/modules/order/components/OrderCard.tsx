import Link from 'next/link';
import Image from 'next/image';
import { Store } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { OrderStatusBadge } from './OrderStatusBadge';
import type { OrderListItem } from '../types/order.types';

// Định dạng tiền VNĐ chuẩn locale vi-VN.
const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount));

interface Props {
    order: OrderListItem;
    href: string;
}

/** Card hiển thị tóm tắt 1 đơn — dùng chung cho buyer list (và sau này có thể seller). */
export function OrderCard({ order, href }: Props) {
    return (
        <Link href={href}>
            <Card className="hover:border-primary transition-colors cursor-pointer">
                <CardContent className="p-4">
                    <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center gap-2">
                            <Store className="h-4 w-4 text-muted-foreground" />
                            <span className="font-medium text-sm">{order.shopName}</span>
                        </div>
                        <OrderStatusBadge status={order.status} size="sm" />
                    </div>
                    {order.items && order.items.length > 0 && (
                        <div className="flex gap-2 mb-3">
                            {/* Chỉ preview tối đa 3 ảnh đầu để giữ card gọn. */}
                            {order.items
                                .slice(0, 3)
                                .map((item) =>
                                    item.productImg ? (
                                        <Image
                                            key={item.id}
                                            src={item.productImg}
                                            alt=""
                                            width={48}
                                            height={48}
                                            className="rounded object-cover"
                                        />
                                    ) : (
                                        <div key={item.id} className="w-12 h-12 rounded bg-gray-100" />
                                    ),
                                )}
                        </div>
                    )}
                    <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground text-xs font-mono">#{order.orderNumber}</span>
                        <span className="font-semibold">{formatVND(order.totalPrice)}</span>
                    </div>
                </CardContent>
            </Card>
        </Link>
    );
}
