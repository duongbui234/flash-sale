'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useCampaignsQuery } from '@/modules/flash-sale';
import { AdminCampaignList } from '@/modules/flash-sale/components/AdminCampaignList';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';
import { ROUTES } from '@/config/routes';
import type { FlashSaleCampaignStatus } from '@/modules/flash-sale';
import { cn } from '@/lib/utils';

const TAB_FILTERS: Record<string, FlashSaleCampaignStatus[] | undefined> = {
    all: undefined,
    live: ['SCHEDULED', 'PRE_WARMING', 'ACTIVE'],
    draft: ['DRAFT'],
    finished: ['ENDED', 'CANCELLED'],
};

const TABS: { value: keyof typeof TAB_FILTERS; label: string }[] = [
    { value: 'live', label: 'Đang / Sắp chạy' },
    { value: 'draft', label: 'Nháp' },
    { value: 'finished', label: 'Đã kết thúc' },
    { value: 'all', label: 'Tất cả' },
];

export default function AdminFlashSaleListPage() {
    const [tab, setTab] = useState<keyof typeof TAB_FILTERS>('live');
    const statuses = TAB_FILTERS[tab];
    const { data, isLoading } = useCampaignsQuery({ statuses, limit: 100 });

    return (
        <>
            <DashboardPageHeader
                eyebrow="Quản trị · Marketing"
                title="Phiên flash sale"
                desc="Tạo, lên lịch, theo dõi và đối soát chiến dịch flash sale."
                actions={
                    <Link
                        href={ROUTES.DASHBOARD.FLASH_SALE_NEW}
                        className="inline-flex items-center gap-2 bg-ink px-4 py-2.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                    >
                        <Plus className="h-4 w-4" />
                        Tạo phiên
                    </Link>
                }
            />

            <DashboardSection>
                <nav className="flex gap-1 border-b border-haze mb-6 overflow-x-auto">
                    {TABS.map((t) => (
                        <button
                            key={t.value}
                            onClick={() => setTab(t.value)}
                            className={cn(
                                'shrink-0 px-5 py-3 text-sm font-medium -mb-px border-b-2 whitespace-nowrap transition-colors',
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
                    <div className="space-y-2">
                        {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="h-12 animate-pulse bg-haze-soft" />
                        ))}
                    </div>
                ) : (
                    <AdminCampaignList campaigns={data ?? []} />
                )}
            </DashboardSection>
        </>
    );
}
