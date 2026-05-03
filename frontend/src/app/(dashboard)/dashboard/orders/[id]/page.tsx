'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ROUTES } from '@/config/routes';
import {
    useOrderDetailQuery,
    useOrderTimelineQuery,
    useConfirmOrderMutation,
    OrderStatusBadge,
    OrderTimeline,
    ShipOrderForm,
} from '@/modules/order';

interface PageProps {
    // Next.js 15 — params là Promise, phải unwrap bằng `use()`.
    params: Promise<{ id: string }>;
}

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount));

export default function SellerOrderDetailPage({ params }: PageProps) {
    const { id } = use(params);
    const { data: order, isLoading, error } = useOrderDetailQuery(id);
    const { data: timeline } = useOrderTimelineQuery(id);
    const confirmMutation = useConfirmOrderMutation(id);
    // State đóng/mở modal bàn giao vận chuyển — đóng tự động sau khi submit thành công.
    const [shipDialogOpen, setShipDialogOpen] = useState(false);

    if (isLoading) {
        return (
            <div className="space-y-4">
                <Skeleton className="h-8 w-1/3" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-48 w-full" />
            </div>
        );
    }

    if (error || !order) {
        return (
            <div className="space-y-4">
                <Link
                    href={ROUTES.DASHBOARD.ORDERS}
                    className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
                >
                    <ChevronLeft className="h-4 w-4 mr-1" />
                    Danh sách đơn
                </Link>
                <Card>
                    <CardContent className="p-8 text-center">
                        <p className="text-muted-foreground">Đơn không tồn tại hoặc bạn không có quyền xem</p>
                    </CardContent>
                </Card>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {/* Header — back link + status badge */}
            <div className="flex items-center justify-between">
                <Link
                    href={ROUTES.DASHBOARD.ORDERS}
                    className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
                >
                    <ChevronLeft className="h-4 w-4 mr-1" />
                    Danh sách đơn
                </Link>
                <OrderStatusBadge status={order.status} />
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="text-lg">
                        Đơn hàng <span className="font-mono">#{order.orderNumber}</span>
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    {/* Thông tin người nhận */}
                    <div>
                        <h3 className="text-sm font-semibold mb-1">Thông tin giao hàng</h3>
                        <p className="text-sm">{order.shippingAddress.recipientName}</p>
                        <p className="text-sm text-muted-foreground">{order.shippingAddress.recipientPhone}</p>
                        <p className="text-sm text-muted-foreground">{order.shippingAddress.addressLine}</p>
                    </div>

                    {/* Danh sách sản phẩm */}
                    <div>
                        <h3 className="text-sm font-semibold mb-2">Sản phẩm ({order.items.length})</h3>
                        <div className="space-y-2">
                            {order.items.map((item) => (
                                <div key={item.id} className="flex items-center gap-3 border rounded p-2">
                                    {item.productImg && (
                                        <Image
                                            src={item.productImg}
                                            alt=""
                                            width={48}
                                            height={48}
                                            className="rounded object-cover"
                                        />
                                    )}
                                    <div className="flex-1 text-sm">
                                        <p>{item.skuInfo?.name ?? `SKU ${item.skuId.slice(0, 8)}`}</p>
                                        <p className="text-xs text-muted-foreground">
                                            {formatVND(item.price)} × {item.quantity}
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Tổng tiền */}
                    <div className="border-t pt-3 flex justify-between text-sm">
                        <span>Tổng cộng</span>
                        <strong>{formatVND(order.totalPrice)}</strong>
                    </div>
                </CardContent>
            </Card>

            {/* Timeline trạng thái */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Lịch sử trạng thái</CardTitle>
                </CardHeader>
                <CardContent>
                    <OrderTimeline events={timeline ?? []} />
                </CardContent>
            </Card>

            {/* Action — chỉ hiện khi đơn đang ở PAID */}
            {order.status === 'PAID' && (
                <Button
                    onClick={() => confirmMutation.mutate()}
                    disabled={confirmMutation.isPending}
                    className="w-full"
                >
                    {confirmMutation.isPending ? 'Đang xác nhận...' : 'Xác nhận đơn'}
                </Button>
            )}

            {/* Action — đơn PROCESSING: mở modal nhập tracking để bàn giao vận chuyển */}
            {order.status === 'PROCESSING' && (
                <Dialog open={shipDialogOpen} onOpenChange={setShipDialogOpen}>
                    <DialogTrigger render={<Button className="w-full">Bàn giao vận chuyển</Button>} />
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>Giao đơn hàng cho vận chuyển</DialogTitle>
                        </DialogHeader>
                        <ShipOrderForm orderId={order.id} onSuccess={() => setShipDialogOpen(false)} />
                    </DialogContent>
                </Dialog>
            )}

            {/* Readonly tracking card — đơn SHIPPED đọc metadata từ event SHIPPED trong timeline */}
            {order.status === 'SHIPPED' && timeline && timeline.length > 0 && (
                <Card>
                    <CardContent className="p-4 text-sm">
                        {(() => {
                            const shipEvent = timeline.find((e) => e.toStatus === 'SHIPPED');
                            if (!shipEvent?.metadata) return null;
                            const meta = shipEvent.metadata as {
                                trackingNumber?: string;
                                provider?: string;
                            };
                            return (
                                <div>
                                    <p className="text-muted-foreground text-xs">Mã vận đơn</p>
                                    <p className="font-mono mt-1">{meta.trackingNumber}</p>
                                    <p className="text-muted-foreground text-xs mt-2">Đơn vị vận chuyển</p>
                                    <p className="mt-1">{meta.provider}</p>
                                </div>
                            );
                        })()}
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
