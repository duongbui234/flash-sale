'use client';

import { Flame } from 'lucide-react';
import { useCampaignsQuery } from '@/modules/flash-sale';
import { CampaignCard } from '@/modules/flash-sale/components/CampaignCard';
import { Container } from '@/shared/components/layout';

export default function FlashSaleListPage() {
    const { data, isLoading, error } = useCampaignsQuery({});

    const grouped = (data ?? []).reduce(
        (acc, c) => {
            if (c.status === 'ACTIVE') acc.live.push(c);
            else if (c.status === 'SCHEDULED' || c.status === 'PRE_WARMING') acc.upcoming.push(c);
            else acc.past.push(c);
            return acc;
        },
        { live: [] as typeof data, upcoming: [] as typeof data, past: [] as typeof data } as {
            live: NonNullable<typeof data>;
            upcoming: NonNullable<typeof data>;
            past: NonNullable<typeof data>;
        },
    );

    return (
        <div className="bg-bone">
            {/* Hero — bone with ember pulse accent */}
            <section className="border-b border-haze">
                <Container size="xl" className="py-14 md:py-24">
                    <p className="eyebrow text-ember flex items-center gap-2">
                        <Flame className="h-3 w-3 pulse-ember" strokeWidth={2.5} />
                        Flash sale · Lịch tuần này
                    </p>
                    <h1 className="mt-4 font-display text-4xl md:text-6xl lg:text-7xl tracking-tight text-ink">
                        Phiên bán theo giờ.
                    </h1>
                    <p className="mt-5 max-w-2xl text-base leading-relaxed text-ash">
                        Mỗi phiên được mở trong khoảng 60 phút. Số lượng có hạn, không pre-order.
                        Đặt được, thanh toán trong 5 phút, không thì nhường lượt cho người sau.
                    </p>
                </Container>
            </section>

            <Container size="xl" className="py-12 md:py-16 space-y-16">
                {isLoading && (
                    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="h-56 animate-pulse border border-haze bg-haze-soft" />
                        ))}
                    </div>
                )}

                {error && (
                    <div className="border border-rust bg-ember-soft p-5 text-sm text-rust">
                        Không tải được danh sách phiên. Vui lòng thử lại.
                    </div>
                )}

                {!isLoading && grouped.live.length === 0 && grouped.upcoming.length === 0 && (
                    <div className="border border-haze bg-card py-24 text-center">
                        <p className="font-display text-2xl text-ink mb-2">
                            Chưa có phiên nào lên đèn
                        </p>
                        <p className="text-sm text-ash">
                            Theo dõi newsletter để biết lịch các phiên sắp tới.
                        </p>
                    </div>
                )}

                {grouped.live.length > 0 && (
                    <section>
                        <header className="border-b border-ember/40 pb-3 mb-6 flex items-baseline justify-between">
                            <h2 className="eyebrow text-ember flex items-center gap-2">
                                <span className="h-2 w-2 rounded-full bg-ember pulse-ember" />
                                Đang lên đèn
                            </h2>
                            <span className="text-xs text-ash tabular">
                                {grouped.live.length} phiên
                            </span>
                        </header>
                        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                            {grouped.live.map((c) => (
                                <CampaignCard key={c.id} campaign={c} />
                            ))}
                        </div>
                    </section>
                )}

                {grouped.upcoming.length > 0 && (
                    <section>
                        <header className="border-b border-haze pb-3 mb-6 flex items-baseline justify-between">
                            <h2 className="eyebrow">Sắp tới</h2>
                            <span className="text-xs text-ash tabular">
                                {grouped.upcoming.length} phiên
                            </span>
                        </header>
                        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                            {grouped.upcoming.map((c) => (
                                <CampaignCard key={c.id} campaign={c} />
                            ))}
                        </div>
                    </section>
                )}

                {grouped.past.length > 0 && (
                    <section>
                        <header className="border-b border-haze pb-3 mb-6 flex items-baseline justify-between">
                            <h2 className="eyebrow">Đã kết thúc</h2>
                            <span className="text-xs text-ash tabular">
                                {grouped.past.length} phiên
                            </span>
                        </header>
                        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 opacity-70">
                            {grouped.past.slice(0, 6).map((c) => (
                                <CampaignCard key={c.id} campaign={c} />
                            ))}
                        </div>
                    </section>
                )}
            </Container>
        </div>
    );
}
