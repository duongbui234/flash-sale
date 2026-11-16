'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ChevronLeft, MapPin, Package } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { Button } from '@/components/ui/button';
import { ROUTES } from '@/config/routes';
import { cn } from '@/lib/utils';
import { useCurrentTime } from '@/shared/hooks/useCurrentTime';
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
import { ReviewForm } from '@/modules/review';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface PageProps {
    params: Promise<{ id: string }>;
}

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
    }).format(Number(amount));

function Block({
    eyebrow,
    children,
    className,
}: {
    eyebrow: string;
    children: React.ReactNode;
    className?: string;
}) {
    return (
        <section className={cn('border border-haze bg-card', className)}>
            <header className="border-b border-haze px-5 py-3.5">
                <p className="eyebrow">{eyebrow}</p>
            </header>
            <div className="px-5 py-5">{children}</div>
        </section>
    );
}

export default function BuyerOrderDetailPage({ params }: PageProps) {
    const { id } = use(params);
    const now = useCurrentTime();
    const { data: order, isLoading, error } = useOrderDetailQuery(id);
    const { data: timeline } = useOrderTimelineQuery(id);
    const confirmDeliveredMutation = useConfirmDeliveredMutation(id);
    const { data: refundList } = useMyRefundRequestsQuery();
    const [cancelOpen, setCancelOpen] = useState(false);
    const [refundOpen, setRefundOpen] = useState(false);
    const [reviewingItem, setReviewingItem] = useState<{ id: string; productId: string } | null>(null);

    if (isLoading) {
        return (
            <Container size="lg" className="py-14 space-y-4">
                <div className="h-8 w-1/3 animate-pulse bg-haze-soft" />
                <div className="h-32 w-full animate-pulse bg-haze-soft" />
                <div className="h-48 w-full animate-pulse bg-haze-soft" />
            </Container>
        );
    }

    if (error || !order) {
        return (
            <Container size="md" className="py-24 text-center">
                <p className="font-display text-3xl text-ink mb-2">Không xem được đơn</p>
                <p className="text-sm text-ash mb-6">
                    Đơn không tồn tại hoặc bạn không có quyền xem.
                </p>
                <Link
                    href={ROUTES.ORDERS.LIST}
                    className="inline-flex items-center gap-2 border border-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase hover:bg-ink hover:text-bone transition-colors"
                >
                    Về danh sách đơn
                </Link>
            </Container>
        );
    }

    const shipEvent = timeline?.find((e) => e.toStatus === 'SHIPPED');
    const tracking =
        shipEvent?.metadata && typeof shipEvent.metadata === 'object'
            ? (shipEvent.metadata as { trackingNumber?: string; provider?: ShippingProvider })
            : null;
    const orderRefund = refundList?.items.find(
        (item) => item.orderId === order.id && item.status !== 'CANCELLED',
    );
    const isRefundEligible =
        !orderRefund &&
        (order.status === 'DELIVERED' || order.status === 'COMPLETED') &&
        !!order.deliveredAt &&
        now !== null && now - new Date(order.deliveredAt).getTime() <= 7 * 86_400_000;
    const isReviewable =
        order.status === 'COMPLETED' &&
        (!orderRefund || orderRefund.status !== 'APPROVED');

    return (
        <Container size="lg" className="py-10 md:py-14 space-y-6">
            <div className="flex items-center justify-between">
                <Link
                    href={ROUTES.ORDERS.LIST}
                    className="group inline-flex items-center gap-1.5 text-sm text-ash hover:text-ink transition-colors"
                >
                    <ChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
                    Danh sách đơn
                </Link>
                <OrderStatusBadge status={order.status} />
            </div>

            <header className="space-y-2">
                <p className="font-mono tabular text-xs text-ash">#{order.orderNumber}</p>
                <h1 className="font-display text-3xl md:text-4xl text-ink tracking-tight">
                    Đơn từ {order.shopName}
                </h1>
            </header>

            <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
                <div className="space-y-6 min-w-0">
                    <Block eyebrow="Sản phẩm">
                        <div className="space-y-3">
                            {order.items.map((item) => {
                                const rawAttrs =
                                    (item.skuAttributes as Record<string, unknown> | null | undefined) ??
                                    (item.skuInfo?.attributes as Record<string, unknown> | undefined) ??
                                    null;
                                const variantLabel = rawAttrs
                                    ? Object.entries(rawAttrs)
                                          .map(([k, v]) => `${k}: ${String(v)}`)
                                          .join(' · ')
                                    : null;
                                const displayName =
                                    item.productName ??
                                    item.skuInfo?.name ??
                                    `SKU ${item.skuId.slice(0, 8)}`;
                                const hasLink = Boolean(item.productId);
                                const productHref = hasLink ? `/products/${item.productId}` : '#';

                                return (
                                    <div
                                        key={item.id}
                                        className="flex items-start gap-4 border border-haze-soft bg-bone p-3"
                                    >
                                        <Link
                                            href={productHref}
                                            aria-disabled={!hasLink}
                                            tabIndex={hasLink ? 0 : -1}
                                            className={cn(
                                                'relative h-20 w-20 shrink-0 overflow-hidden border border-haze bg-haze-soft',
                                                !hasLink && 'pointer-events-none',
                                            )}
                                        >
                                            {item.productImg ? (
                                                <Image
                                                    src={item.productImg}
                                                    alt={displayName}
                                                    fill
                                                    sizes="80px"
                                                    className="object-cover"
                                                />
                                            ) : (
                                                <span className="absolute inset-0 flex items-center justify-center font-display text-3xl text-ink/15">
                                                    {displayName[0]?.toUpperCase() ?? '·'}
                                                </span>
                                            )}
                                        </Link>

                                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                                            <Link
                                                href={productHref}
                                                aria-disabled={!hasLink}
                                                tabIndex={hasLink ? 0 : -1}
                                                className={cn(
                                                    'text-sm font-medium text-ink leading-snug line-clamp-2',
                                                    hasLink && 'hover:text-ember transition-colors',
                                                    !hasLink && 'pointer-events-none',
                                                )}
                                            >
                                                {displayName}
                                            </Link>
                                            {variantLabel && (
                                                <p className="text-xs text-ash">{variantLabel}</p>
                                            )}
                                            <p className="text-xs text-ash tabular">
                                                {formatVND(item.price)} × {item.quantity}
                                            </p>
                                            {isReviewable && item.productId && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    className="mt-2 self-start"
                                                    onClick={() =>
                                                        setReviewingItem({
                                                            id: item.id,
                                                            productId: item.productId!,
                                                        })
                                                    }
                                                >
                                                    Viết đánh giá
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="mt-5 border-t border-haze pt-4 flex items-baseline justify-between">
                            <span className="text-sm text-ash">Tổng cộng</span>
                            <span className="font-display tabular text-2xl text-ink">
                                {formatVND(order.totalPrice)}
                            </span>
                        </div>
                    </Block>

                    <Block eyebrow="Địa chỉ giao hàng">
                        <div className="flex gap-3 text-sm">
                            <MapPin className="h-4 w-4 text-ash mt-0.5 shrink-0" strokeWidth={1.5} />
                            <div className="space-y-0.5">
                                <p className="font-medium text-ink">
                                    {order.shippingAddress.recipientName}
                                </p>
                                <p className="text-ash">{order.shippingAddress.recipientPhone}</p>
                                <p className="text-ash">{order.shippingAddress.addressLine}</p>
                            </div>
                        </div>
                    </Block>

                    {tracking?.trackingNumber && tracking.provider && (
                        <Block eyebrow="Theo dõi vận chuyển">
                            <TrackingDisplay
                                trackingNumber={tracking.trackingNumber}
                                provider={tracking.provider}
                            />
                        </Block>
                    )}
                </div>

                <aside className="space-y-4 lg:sticky lg:top-28 lg:self-start">
                    <Block eyebrow="Lịch sử trạng thái">
                        <OrderTimeline events={timeline ?? []} />
                    </Block>

                    {(order.status === 'PENDING' || order.status === 'PAID') && (
                        <>
                            <button
                                type="button"
                                onClick={() => setCancelOpen(true)}
                                className="w-full border border-rust px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-rust hover:bg-rust hover:text-bone transition-colors"
                            >
                                Huỷ đơn
                            </button>
                            <CancelOrderModal
                                orderId={order.id}
                                open={cancelOpen}
                                onClose={() => setCancelOpen(false)}
                            />
                        </>
                    )}

                    {order.status === 'SHIPPED' && (
                        <div className="space-y-2">
                            <button
                                type="button"
                                onClick={() => confirmDeliveredMutation.mutate()}
                                disabled={confirmDeliveredMutation.isPending}
                                className="w-full inline-flex items-center justify-center gap-2 bg-ink px-5 py-3.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                            >
                                <Package className="h-4 w-4" />
                                {confirmDeliveredMutation.isPending ? 'Đang xác nhận…' : 'Đã nhận hàng'}
                            </button>
                            <p className="text-[10px] text-ash text-center">
                                Sau 7 ngày, đơn tự động hoàn tất.
                            </p>
                        </div>
                    )}

                    {orderRefund ? (
                        <Block eyebrow="Yêu cầu hoàn tiền">
                            <div className="space-y-2">
                                <RefundRequestStatusBadge status={orderRefund.status} />
                                {orderRefund.adminNote && (
                                    <p className="text-xs text-ash">Ghi chú: {orderRefund.adminNote}</p>
                                )}
                            </div>
                        </Block>
                    ) : isRefundEligible ? (
                        <>
                            <button
                                type="button"
                                onClick={() => setRefundOpen(true)}
                                className="w-full border border-ink px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                            >
                                Yêu cầu hoàn tiền
                            </button>
                            <RefundRequestModal
                                orderId={order.id}
                                open={refundOpen}
                                onOpenChange={setRefundOpen}
                            />
                        </>
                    ) : null}

                    {order.groupId && (
                        <Link
                            href={ROUTES.ORDER.SUCCESS(order.groupId)}
                            className="block text-center text-sm text-ink underline underline-offset-4 hover:text-ember"
                        >
                            Xem nhóm đơn cùng đặt
                        </Link>
                    )}
                </aside>
            </div>

            <Dialog
                open={!!reviewingItem}
                onOpenChange={(open) => !open && setReviewingItem(null)}
            >
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>Đánh giá sản phẩm</DialogTitle>
                    </DialogHeader>
                    {reviewingItem && (
                        <ReviewForm
                            productId={reviewingItem.productId}
                            orderItemId={reviewingItem.id}
                            onDone={() => setReviewingItem(null)}
                        />
                    )}
                </DialogContent>
            </Dialog>
        </Container>
    );
}
