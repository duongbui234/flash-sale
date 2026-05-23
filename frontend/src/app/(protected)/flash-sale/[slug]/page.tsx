'use client';

import { useCallback, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Flame } from 'lucide-react';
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
import { PERMISSIONS, useAuthStore } from '@/modules/auth';
import { Container } from '@/shared/components/layout';

const TERMINAL_OR_INACTIVE = ['ENDED', 'CANCELLED'] as const;

export default function FlashSaleDetailPage() {
    const params = useParams<{ slug: string }>();
    const router = useRouter();
    const slug = params.slug;

    const { data: campaign, isLoading } = useCampaignDetailQuery(slug, { refetchInterval: 5000 });
    const campaignId = campaign?.id ?? null;

    const [activeSkuId, setActiveSkuId] = useState<string | null>(null);
    const [joinResult, setJoinResult] = useState<{ position: number; estimatedWaitSeconds: number } | null>(null);
    const [totalInQueue, setTotalInQueue] = useState<number | null>(null);
    const [realtimeStocks, setRealtimeStocks] = useState<Record<string, number>>({});
    const [checkoutOpen, setCheckoutOpen] = useState(false);
    const [checkoutExpiresAt, setCheckoutExpiresAt] = useState<Date | null>(null);
    const [purchaseCompleted, setPurchaseCompleted] = useState(false);

    const joinMutation = useJoinQueueMutation(campaignId ?? '');
    const placeOrderMutation = usePlaceFlashSaleOrderMutation(campaignId ?? '');
    const canJoin = useAuthStore((s) => s.can(PERMISSIONS.FLASH_SALE.JOIN));

    useQueuePositionQuery(campaignId, { enabled: !!joinResult && !checkoutOpen });

    useFlashSaleSubscription(campaignId, {
        onCheckoutReady: (payload) => {
            if (purchaseCompleted) return;
            setCheckoutExpiresAt(new Date(Date.now() + payload.expiresInSeconds * 1000));
            setCheckoutOpen(true);
            toast.success('Đến lượt bạn — vui lòng xác nhận trong 5 phút!');
        },
        onStockUpdate: (payload) => setRealtimeStocks(payload.stocks),
        onQueuePosition: (payload) => setTotalInQueue(payload.totalInQueue),
        onCampaignEnded: () => {
            toast.info('Phiên flash sale đã kết thúc');
            router.refresh();
        },
        onOrderResult: (payload) => {
            if (payload.status !== 'success') toast.error(payload.message);
        },
    });

    const activeItem = useMemo(
        () => campaign?.items.find((it) => it.skuId === activeSkuId) ?? null,
        [campaign, activeSkuId],
    );

    const handleBuy = useCallback(
        async (skuId: string) => {
            if (!campaign) return;
            if (!canJoin) {
                toast.error('Tài khoản hiện tại không thể tham gia flash sale');
                return;
            }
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
        [campaign, canJoin, joinMutation],
    );

    const handleConfirmPurchase = useCallback(async () => {
        if (!campaign || !activeItem) return;
        try {
            const idempotencyKey =
                typeof crypto !== 'undefined' && 'randomUUID' in crypto
                    ? crypto.randomUUID()
                    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            const order = await placeOrderMutation.mutateAsync({
                input: { skuId: activeItem.skuId, quantity: 1 },
                idempotencyKey,
            });
            setPurchaseCompleted(true);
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
            <div className="bg-velvet text-bone min-h-screen ember">
                <Container size="xl" className="py-20 space-y-6">
                    <div className="h-8 w-1/3 animate-pulse bg-bone/10" />
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="h-48 animate-pulse bg-bone/10" />
                        ))}
                    </div>
                </Container>
            </div>
        );
    }

    if (!campaign) {
        return (
            <Container size="md" className="py-24 text-center">
                <p className="font-display text-3xl text-ink mb-2">Không tìm thấy phiên</p>
                <p className="text-sm text-ash">Phiên có thể đã bị xoá hoặc URL sai.</p>
            </Container>
        );
    }

    const isLive = campaign.status === 'ACTIVE';
    const isUpcoming = campaign.status === 'SCHEDULED' || campaign.status === 'PRE_WARMING';
    const isFinished = TERMINAL_OR_INACTIVE.includes(
        campaign.status as (typeof TERMINAL_OR_INACTIVE)[number],
    );

    // Ember showtime when LIVE; chassis bone for upcoming / finished
    const showtime = isLive;

    return (
        <div className={showtime ? 'ember bg-velvet text-bone min-h-screen' : 'bg-bone'}>
            {/* Hero strip */}
            <section
                className={
                    showtime
                        ? 'relative overflow-hidden border-b border-ember/30'
                        : 'border-b border-haze'
                }
            >
                {showtime && (
                    <div
                        aria-hidden="true"
                        className="absolute inset-0 opacity-60 pointer-events-none"
                        style={{
                            background:
                                'radial-gradient(80% 100% at 10% 100%, rgba(255,77,41,0.35), transparent 60%), radial-gradient(60% 80% at 90% 0%, rgba(232,162,58,0.25), transparent 70%)',
                        }}
                    />
                )}
                <Container size="xl" className="relative py-12 md:py-20 grid gap-8 md:grid-cols-12 md:items-end">
                    <div className="md:col-span-7 space-y-4">
                        <p
                            className={
                                showtime
                                    ? 'eyebrow text-ember flex items-center gap-2'
                                    : 'eyebrow flex items-center gap-2 text-ash'
                            }
                        >
                            <Flame className={showtime ? 'h-3 w-3 pulse-ember' : 'h-3 w-3'} strokeWidth={2.5} />
                            Phiên flash sale
                        </p>
                        <h1
                            className={
                                showtime
                                    ? 'font-display text-4xl md:text-6xl tracking-tight text-bone leading-[1]'
                                    : 'font-display text-4xl md:text-6xl tracking-tight text-ink leading-[1]'
                            }
                        >
                            {campaign.name}
                        </h1>
                        <div className="flex items-center gap-3">
                            <CampaignStatusBadge status={campaign.status} />
                            <span
                                className={
                                    showtime
                                        ? 'font-mono tabular text-xs text-bone/60'
                                        : 'font-mono tabular text-xs text-ash'
                                }
                            >
                                {new Date(campaign.startTime).toLocaleString('vi-VN', {
                                    weekday: 'long',
                                    day: '2-digit',
                                    month: 'long',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                })}
                            </span>
                        </div>
                    </div>

                    <div className="md:col-span-5 md:text-right">
                        {isUpcoming && (
                            <>
                                <p className={showtime ? 'eyebrow text-bone/60' : 'eyebrow'}>
                                    Bắt đầu sau
                                </p>
                                <CountdownTimer
                                    target={campaign.startTime}
                                    variant="block"
                                    className="mt-3 text-ink md:justify-end"
                                />
                            </>
                        )}
                        {isLive && (
                            <>
                                <p className="eyebrow text-bone/60">Kết thúc sau</p>
                                <CountdownTimer
                                    target={campaign.endTime}
                                    variant="block"
                                    className="mt-3 text-ember md:justify-end"
                                />
                            </>
                        )}
                        {isFinished && (
                            <p className="text-sm italic text-ash">Phiên đã đóng đèn.</p>
                        )}
                    </div>
                </Container>
            </section>

            <Container size="xl" className="py-10 md:py-14">
                {joinResult && !checkoutOpen && (
                    <QueueWaitingScreen
                        position={joinResult.position}
                        estimatedWaitSeconds={joinResult.estimatedWaitSeconds}
                        totalInQueue={totalInQueue}
                    />
                )}

                {!joinResult && (
                    <>
                        {!canJoin && (
                            <div className="mb-6 border border-amber-glow/40 bg-amber-glow/10 px-5 py-3 text-sm text-amber-glow">
                                Chỉ tài khoản người mua được tham gia flash sale.
                            </div>
                        )}
                        <FlashSaleItemGrid
                            items={campaign.items}
                            realtimeStocks={realtimeStocks}
                            onBuy={handleBuy}
                            isLive={isLive}
                            isPurchasing={joinMutation.isPending}
                            canJoin={canJoin}
                        />
                    </>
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
                    <div className="mt-6 text-center">
                        <button
                            type="button"
                            onClick={() => setJoinResult(null)}
                            className={
                                showtime
                                    ? 'text-sm text-bone/70 underline underline-offset-4 hover:text-bone'
                                    : 'text-sm text-ash underline underline-offset-4 hover:text-ink'
                            }
                        >
                            Thoát hàng chờ
                        </button>
                    </div>
                )}
            </Container>
        </div>
    );
}
