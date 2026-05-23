'use client';

import { useState } from 'react';
import { Container } from '@/shared/components/layout';
import { useMyVouchersQuery, VoucherCard } from '@/modules/voucher';
import type { WalletStatus } from '@/modules/voucher';
import { cn } from '@/lib/utils';

const TABS: { value: WalletStatus; label: string }[] = [
    { value: 'usable', label: 'Có thể dùng' },
    { value: 'used', label: 'Đã dùng' },
    { value: 'expired', label: 'Hết hạn' },
];

export default function MyVouchersPage() {
    const [status, setStatus] = useState<WalletStatus>('usable');
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
        useMyVouchersQuery(status);

    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="xl" className="py-10 md:py-14">
                    <p className="eyebrow">Ví voucher</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Mã đã lưu của bạn
                    </h1>
                </Container>
            </section>

            <Container size="xl" className="py-10">
                <nav className="border-b border-haze flex gap-1">
                    {TABS.map((t) => (
                        <button
                            key={t.value}
                            onClick={() => setStatus(t.value)}
                            className={cn(
                                'px-5 py-3 text-sm font-medium -mb-px border-b-2 transition-colors',
                                status === t.value
                                    ? 'border-ink text-ink'
                                    : 'border-transparent text-ash hover:text-ink',
                            )}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>

                <div className="mt-8">
                    {isLoading ? (
                        <div className="grid gap-4 md:grid-cols-2">
                            {Array.from({ length: 4 }).map((_, i) => (
                                <div key={i} className="h-28 animate-pulse bg-haze-soft" />
                            ))}
                        </div>
                    ) : items.length === 0 ? (
                        <div className="border border-haze bg-card py-20 text-center">
                            <p className="font-display text-2xl text-ink mb-2">Trống</p>
                            <p className="text-sm text-ash">
                                {status === 'usable'
                                    ? 'Bạn chưa lưu voucher nào.'
                                    : status === 'used'
                                      ? 'Chưa có voucher nào đã dùng.'
                                      : 'Không có voucher nào hết hạn.'}
                            </p>
                        </div>
                    ) : (
                        <div className="grid gap-4 md:grid-cols-2">
                            {items.map((w) => (
                                <VoucherCard
                                    key={w.id}
                                    voucher={w.coupon}
                                    isClaimed
                                    isUsed={status === 'used'}
                                    isExpired={status === 'expired'}
                                />
                            ))}
                        </div>
                    )}
                    {hasNextPage && (
                        <div className="mt-10 flex justify-center">
                            <button
                                onClick={() => fetchNextPage()}
                                disabled={isFetchingNextPage}
                                className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                            >
                                {isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                            </button>
                        </div>
                    )}
                </div>
            </Container>
        </div>
    );
}
