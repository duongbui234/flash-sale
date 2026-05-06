'use client';

import { useCallback, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { CountdownTimer } from '@/components/flash-sale/CountdownTimer';
import { CampaignStatusBadge } from '@/modules/flash-sale/components/CampaignStatusBadge';
import { FlashSaleItemGrid } from '@/modules/flash-sale/components/FlashSaleItemGrid';
import { QueueWaitingScreen } from '@/modules/flash-sale/components/QueueWaitingScreen';
import { CheckoutReadyDialog } from '@/modules/flash-sale/components/CheckoutReadyDialog';
import {
    useCampaignDetailQuery,
    useJoinQueueMutation,
    useQueuePositionQuery,
    usePlaceFlashSaleOrderMutation,
} from '@/modules/flash-sale';
import { useFlashSaleSubscription } from '@/modules/realtime';
import { ROUTES } from '@/config/routes';

// ============================================================================
// /flash-sale/[slug] — campaign detail page (buyer).
//
// 4 phases UI:
//   1. SCHEDULED/PRE_WARMING → countdown to start, grid disabled
//   2. ACTIVE — chưa join queue → grid + nút "Mua ngay"
//   3. ACTIVE — đã join, chưa được gọi → QueueWaitingScreen
//   4. CHECKOUT_READY → CheckoutReadyDialog (auto-open via WS)
// ============================================================================

const TERMINAL_OR_INACTIVE = ['ENDED', 'CANCELLED'] as const;

export default function FlashSaleDetailPage() {
    const params = useParams<{ slug: string }>();
    const router = useRouter();
    const slug = params.slug;

    // Polling 5s khi ACTIVE để cập nhật stock từ Redis (WS là kênh chính, polling là fallback).
    const { data: campaign, isLoading } = useCampaignDetailQuery(slug, { refetchInterval: 5000 });
    const campaignId = campaign?.id ?? null;

    const [activeSkuId, setActiveSkuId] = useState<string | null>(null);
    const [joinResult, setJoinResult] = useState<{ position: number; estimatedWaitSeconds: number } | null>(null);
    const [totalInQueue, setTotalInQueue] = useState<number | null>(null);
    const [realtimeStocks, setRealtimeStocks] = useState<Record<string, number>>({});
    const [checkoutOpen, setCheckoutOpen] = useState(false);
    const [checkoutExpiresAt, setCheckoutExpiresAt] = useState<Date | null>(null);

    const joinMutation = useJoinQueueMutation(campaignId ?? '');
    const placeOrderMutation = usePlaceFlashSaleOrderMutation(campaignId ?? '');

    // Polling fallback cho queue position (đặc biệt khi WS chưa connect).
    useQueuePositionQuery(campaignId, { enabled: !!joinResult && !checkoutOpen });

    useFlashSaleSubscription(campaignId, {
        onCheckoutReady: (payload) => {
            setCheckoutExpiresAt(new Date(Date.now() + payload.expiresInSeconds * 1000));
            setCheckoutOpen(true);
            toast.success('Đến lượt bạn — vui lòng xác nhận trong 5 phút!');
        },
        onStockUpdate: (payload) => setRealtimeStocks(payload.stocks),
        onQueuePosition: (payload) => setTotalInQueue(payload.totalInQueue),
        onCampaignEnded: () => {
            toast.info('Chiến dịch Flash Sale đã kết thúc');
            router.refresh();
        },
        onOrderResult: (payload) => {
            if (payload.status === 'success' && payload.orderId) {
                toast.success('Đặt hàng thành công!');
                router.push(ROUTES.ORDERS.DETAIL(payload.orderId));
            } else {
                toast.error(payload.message);
            }
        },
    });

    const activeItem = useMemo(
        () => campaign?.items.find((it) => it.skuId === activeSkuId) ?? null,
        [campaign, activeSkuId],
    );

    const handleBuy = useCallback(
        async (skuId: string) => {
            if (!campaign) return;
            setActiveSkuId(skuId);
            try {
                const result = await joinMutation.mutateAsync();
                setJoinResult(result);
            } catch (err: unknown) {
                const e = err as { response?: { data?: { msg?: string } } };
                toast.error(e.response?.data?.msg ?? 'Không thể join queue, vui lòng thử lại');
                setActiveSkuId(null);
            }
        },
        [campaign, joinMutation],
    );

    const handleConfirmPurchase = useCallback(async () => {
        if (!campaign || !activeItem) return;
        try {
            const idempotencyKey = (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
                ? crypto.randomUUID()
                : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            const order = await placeOrderMutation.mutateAsync({
                input: { skuId: activeItem.skuId, quantity: 1 },
                idempotencyKey,
            });
            setCheckoutOpen(false);
            toast.success(`Đã tạo đơn ${order.orderNumber}`);
            router.push(ROUTES.ORDERS.DETAIL(order.id));
        } catch (err: unknown) {
            const e = err as { response?: { data?: { msg?: string } } };
            toast.error(e.response?.data?.msg ?? 'Đặt hàng thất bại');
        }
    }, [campaign, activeItem, placeOrderMutation, router]);

    if (isLoading) {
        return (
            <div className="mx-auto max-w-5xl px-4 py-6">
                <Skeleton className="mb-4 h-8 w-1/2" />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, i) => (
                        <Skeleton key={i} className="h-48" />
                    ))}
                </div>
            </div>
        );
    }

    if (!campaign) {
        return <div className="p-8 text-center text-muted-foreground">Không tìm thấy chiến dịch</div>;
    }

    const isLive = campaign.status === 'ACTIVE';
    const isUpcoming = campaign.status === 'SCHEDULED' || campaign.status === 'PRE_WARMING';
    const isFinished = TERMINAL_OR_INACTIVE.includes(
        campaign.status as (typeof TERMINAL_OR_INACTIVE)[number],
    );

    return (
        <div className="mx-auto max-w-5xl px-4 py-6">
            <header className="mb-6 space-y-2">
                <div className="flex items-center gap-3">
                    <h1 className="text-2xl font-bold">{campaign.name}</h1>
                    <CampaignStatusBadge status={campaign.status} />
                </div>
                {isUpcoming && (
                    <p className="text-sm text-muted-foreground">
                        Bắt đầu sau <CountdownTimer target={campaign.startTime} className="text-foreground" />
                    </p>
                )}
                {isLive && (
                    <p className="text-sm text-muted-foreground">
                        Kết thúc sau <CountdownTimer target={campaign.endTime} className="text-foreground" />
                    </p>
                )}
                {isFinished && (
                    <p className="text-sm text-muted-foreground">Chiến dịch đã kết thúc.</p>
                )}
            </header>

            {joinResult && !checkoutOpen && (
                <QueueWaitingScreen
                    position={joinResult.position}
                    estimatedWaitSeconds={joinResult.estimatedWaitSeconds}
                    totalInQueue={totalInQueue}
                />
            )}

            {!joinResult && (
                <FlashSaleItemGrid
                    items={campaign.items}
                    realtimeStocks={realtimeStocks}
                    onBuy={handleBuy}
                    isLive={isLive}
                    isPurchasing={joinMutation.isPending}
                />
            )}

            {activeItem && (
                <CheckoutReadyDialog
                    open={checkoutOpen}
                    onClose={() => setCheckoutOpen(false)}
                    onConfirm={handleConfirmPurchase}
                    isConfirming={placeOrderMutation.isPending}
                    expiresAt={checkoutExpiresAt}
                    skuLabel={activeItem.skuId}
                    flashSalePrice={activeItem.flashSalePrice}
                />
            )}

            {joinResult && !checkoutOpen && (
                <div className="mt-4 text-center">
                    <Button variant="ghost" size="sm" onClick={() => setJoinResult(null)}>
                        Thoát hàng chờ
                    </Button>
                </div>
            )}
        </div>
    );
}
