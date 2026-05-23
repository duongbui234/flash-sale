'use client';

import { useState } from 'react';
import { Container } from '@/shared/components/layout';
import { RefundRequestCard, useMyRefundRequestsQuery } from '@/modules/refund';
import type { RefundRequestStatus } from '@/modules/refund';
import { cn } from '@/lib/utils';

const TABS: Array<{ value: RefundRequestStatus | 'ALL'; label: string }> = [
    { value: 'ALL', label: 'Tất cả' },
    { value: 'PENDING', label: 'Đang chờ' },
    { value: 'APPROVED', label: 'Đã duyệt' },
    { value: 'REJECTED', label: 'Từ chối' },
    { value: 'CANCELLED', label: 'Đã huỷ' },
];

export default function MyRefundRequestsPage() {
    const [tab, setTab] = useState<RefundRequestStatus | 'ALL'>('ALL');
    const { data, isLoading } = useMyRefundRequestsQuery(
        tab === 'ALL' ? {} : { status: tab },
    );

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="lg" className="py-10 md:py-14">
                    <p className="eyebrow">Tài khoản · Hoàn tiền</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Yêu cầu hoàn tiền
                    </h1>
                    <p className="mt-2 max-w-md text-sm text-ash">
                        Theo dõi trạng thái các yêu cầu đã gửi cho admin.
                    </p>
                </Container>
            </section>

            <Container size="lg" className="py-10">
                <nav className="border-b border-haze flex gap-1 mb-6 overflow-x-auto">
                    {TABS.map((t) => (
                        <button
                            key={t.value}
                            onClick={() => setTab(t.value)}
                            className={cn(
                                'shrink-0 px-5 py-3 text-sm font-medium -mb-px border-b-2 transition-colors whitespace-nowrap',
                                tab === t.value
                                    ? 'border-ink text-ink'
                                    : 'border-transparent text-ash hover:text-ink',
                            )}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>

                {isLoading ? (
                    <div className="space-y-3">
                        {Array.from({ length: 3 }).map((_, i) => (
                            <div key={i} className="h-28 animate-pulse bg-haze-soft" />
                        ))}
                    </div>
                ) : !data?.items.length ? (
                    <div className="border border-haze bg-card py-20 text-center">
                        <p className="font-display text-2xl text-ink mb-2">
                            Chưa có yêu cầu
                        </p>
                        <p className="text-sm text-ash">
                            Bạn chưa gửi yêu cầu hoàn tiền nào.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {data.items.map((request) => (
                            <RefundRequestCard key={request.id} request={request} />
                        ))}
                    </div>
                )}
            </Container>
        </div>
    );
}
