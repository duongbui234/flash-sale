'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowUpRight, Wallet } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { useVouchersQuery, useClaimVoucherMutation, VoucherCard } from '@/modules/voucher';
import type { CouponKind } from '@/modules/voucher';
import { cn } from '@/lib/utils';

type TabValue = 'all' | CouponKind;

const TABS: { value: TabValue; label: string }[] = [
    { value: 'all', label: 'Tất cả' },
    { value: 'DISCOUNT', label: 'Giảm giá' },
    { value: 'SHIPPING', label: 'Freeship' },
];

export default function VoucherHubPage() {
    const [tab, setTab] = useState<TabValue>('all');
    const kind: CouponKind | undefined = tab === 'all' ? undefined : tab;
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
        useVouchersQuery({ kind });
    const claim = useClaimVoucherMutation();

    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="xl" className="py-10 md:py-14 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                    <div>
                        <p className="eyebrow">Voucher Hub</p>
                        <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                            Mã giảm giá có sẵn
                        </h1>
                        <p className="mt-2 max-w-md text-sm text-ash">
                            Lưu mã vào ví, dùng tại bước thanh toán. Không hết hạn đến khi bạn quên.
                        </p>
                    </div>
                    <Link
                        href="/vouchers/my"
                        className="self-start md:self-auto group inline-flex items-center gap-2 border border-ink px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                    >
                        <Wallet className="h-4 w-4" />
                        Ví voucher của tôi
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                </Container>
            </section>

            <Container size="xl" className="py-10">
                <nav className="border-b border-haze flex gap-1">
                    {TABS.map((t) => (
                        <button
                            key={t.value}
                            onClick={() => setTab(t.value)}
                            className={cn(
                                'px-5 py-3 text-sm font-medium -mb-px border-b-2 transition-colors',
                                tab === t.value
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
                            <p className="font-display text-2xl text-ink mb-2">Chưa có voucher</p>
                            <p className="text-sm text-ash">
                                Quay lại sau hoặc theo dõi newsletter để nhận thông tin mã mới.
                            </p>
                        </div>
                    ) : (
                        <div className="grid gap-4 md:grid-cols-2">
                            {items.map((v) => (
                                <VoucherCard
                                    key={v.id}
                                    voucher={v}
                                    onClaim={(code) => claim.mutate(code)}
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
