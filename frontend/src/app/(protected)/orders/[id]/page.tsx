'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ChevronLeft } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/config/routes';
import { Button } from '@/components/ui/button';
import {
    useOrderDetailQuery,
    useOrderTimelineQuery,
    useConfirmDeliveredMutation,
    OrderStatusBadge,
    OrderTimeline,
    TrackingDisplay,
    CancelOrderModal,
} from '@/modules/order';
import type { ShippingProvider } from '@/modules/order';
import {
    RefundRequestModal,
    RefundRequestStatusBadge,
    useMyRefundRequestsQuery,
} from '@/modules/refund';

interface PageProps {
    params: Promise<{ id: string }>;
}

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount));

export default function BuyerOrderDetailPage({ params }: PageProps) {
    const { id } = use(params);
    const { data: order, isLoading, error } = useOrderDetailQuery(id);
    const { data: timeline } = useOrderTimelineQuery(id);
    const confirmDeliveredMutation = useConfirmDeliveredMutation(id);
    const { data: refundList } = useMyRefundRequestsQuery();
    const [cancelOpen, setCancelOpen] = useState(false);
    const [refundOpen, setRefundOpen] = useState(false);

    if (isLoading) {
        return (
            <div className="max-w-[800px] mx-auto p-4 space-y-4">
                <Skeleton className="h-8 w-1/3" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-24 w-full" />
            </div>
        );
    }

    if (error || !order) {
        return (
            <div className="max-w-[800px] mx-auto p-4">
                <Card>
                    <CardContent className="py-8 text-center text-muted-foreground">
                        Đơn không tồn tại hoặc bạn không có quyền xem.
                    </CardContent>
                </Card>
            </div>
        );
    }

    // Lấy tracking info từ metadata của event SHIPPED trong timeline.
    const shipEvent = timeline?.find((e) => e.toStatus === 'SHIPPED');
    const tracking =
        shipEvent?.metadata && typeof shipEvent.metadata === 'object'
            ? (shipEvent.metadata as { trackingNumber?: string; provider?: ShippingProvider })
            : null;
    const orderRefund = refundList?.items.find((item) => item.orderId === order.id && item.status !== 'CANCELLED');
    const isRefundEligible =
        !orderRefund &&
        (order.status === 'DELIVERED' || order.status === 'COMPLETED') &&
        !!order.deliveredAt &&
        Date.now() - new Date(order.deliveredAt).getTime() <= 7 * 86_400_000;

    return (
        <div className="max-w-[800px] mx-auto p-4 space-y-4">
            <div className="flex items-center justify-between">
                <Link
                    href={ROUTES.ORDERS.LIST}
                    className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
                >
                    <ChevronLeft className="h-4 w-4 mr-1" />
                    Đơn mua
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
                    <div>
                        <h3 className="text-sm font-semibold mb-1">Cửa hàng</h3>
                        <p className="text-sm">{order.shopName}</p>
                    </div>

                    <div>
                        <h3 className="text-sm font-semibold mb-1">Địa chỉ giao hàng</h3>
                        <p className="text-sm">{order.shippingAddress.recipientName}</p>
                        <p className="text-sm text-muted-foreground">{order.shippingAddress.recipientPhone}</p>
                        <p className="text-sm text-muted-foreground">{order.shippingAddress.addressLine}</p>
                    </div>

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

                    <div className="border-t pt-3 flex justify-between text-sm">
                        <span>Tổng cộng</span>
                        <strong>{formatVND(order.totalPrice)}</strong>
                    </div>
                </CardContent>
            </Card>

            {/* Tracking — chỉ hiện khi đơn đã được ship và có metadata vận chuyển */}
            {tracking?.trackingNumber && tracking.provider && (
                <Card>
                    <CardHeader>
                        <CardTitle className="text-base">Theo dõi vận chuyển</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <TrackingDisplay trackingNumber={tracking.trackingNumber} provider={tracking.provider} />
                    </CardContent>
                </Card>
            )}

            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Lịch sử trạng thái</CardTitle>
                </CardHeader>
                <CardContent>
                    <OrderTimeline events={timeline ?? []} />
                </CardContent>
            </Card>

            {/* Nút huỷ đơn — chỉ khả dụng khi trạng thái còn trong PENDING hoặc PAID */}
            {(order.status === 'PENDING' || order.status === 'PAID') && (
                <>
                    <Button variant="outline" className="w-full" onClick={() => setCancelOpen(true)}>
                        Huỷ đơn
                    </Button>
                    <CancelOrderModal orderId={order.id} open={cancelOpen} onClose={() => setCancelOpen(false)} />
                </>
            )}

            {/* Nút xác nhận đã nhận hàng — chỉ hiện khi đơn đang ở trạng thái SHIPPED */}
            {order.status === 'SHIPPED' && (
                <div className="space-y-2">
                    <Button
                        className="w-full"
                        onClick={() => confirmDeliveredMutation.mutate()}
                        disabled={confirmDeliveredMutation.isPending}
                    >
                        {confirmDeliveredMutation.isPending ? 'Đang xác nhận...' : 'Đã nhận hàng'}
                    </Button>
                    <p className="text-xs text-muted-foreground text-center">
                        Sau 7 ngày kể từ khi giao, đơn sẽ tự động xác nhận hoàn tất
                    </p>
                </div>
            )}

            {orderRefund ? (
                <Card>
                    <CardContent className="p-4">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="text-muted-foreground">Yêu cầu hoàn tiền:</span>
                            <RefundRequestStatusBadge status={orderRefund.status} />
                            {orderRefund.adminNote && (
                                <span className="text-muted-foreground">Ghi chú: {orderRefund.adminNote}</span>
                            )}
                        </div>
                    </CardContent>
                </Card>
            ) : isRefundEligible ? (
                <>
                    <Button variant="outline" className="w-full" onClick={() => setRefundOpen(true)}>
                        Yêu cầu hoàn tiền
                    </Button>
                    <RefundRequestModal orderId={order.id} open={refundOpen} onOpenChange={setRefundOpen} />
                </>
            ) : null}

            {/* Link về nhóm đơn cùng đặt (multi-shop checkout) */}
            {order.groupId && (
                <Link
                    href={ROUTES.ORDER.SUCCESS(order.groupId)}
                    className="text-sm text-primary hover:underline block text-center"
                >
                    Xem nhóm đơn cùng đặt
                </Link>
            )}
        </div>
    );
}
