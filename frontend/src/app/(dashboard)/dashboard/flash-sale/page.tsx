'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useCampaignsQuery } from '@/modules/flash-sale';
import { AdminCampaignList } from '@/modules/flash-sale/components/AdminCampaignList';
import { ROUTES } from '@/config/routes';
import type { FlashSaleCampaignStatus } from '@/modules/flash-sale';

// ============================================================================
// /dashboard/flash-sale — admin list campaigns với filter theo status.
// ============================================================================

const TAB_FILTERS: Record<string, FlashSaleCampaignStatus[] | undefined> = {
    all: undefined,
    live: ['SCHEDULED', 'PRE_WARMING', 'ACTIVE'],
    draft: ['DRAFT'],
    finished: ['ENDED', 'CANCELLED'],
};

export default function AdminFlashSaleListPage() {
    const [tab, setTab] = useState<keyof typeof TAB_FILTERS>('live');
    const statuses = TAB_FILTERS[tab];
    const { data, isLoading } = useCampaignsQuery({ statuses, limit: 100 });

    return (
        <div className="space-y-6">
            <header className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold">Flash Sale Campaigns</h1>
                    <p className="text-sm text-muted-foreground">
                        Quản lý chiến dịch Flash Sale: tạo, lên lịch, theo dõi, đối soát.
                    </p>
                </div>
                <Link href={ROUTES.DASHBOARD.FLASH_SALE_NEW}>
                    <Button>
                        <Plus className="mr-2 h-4 w-4" />
                        Tạo campaign
                    </Button>
                </Link>
            </header>

            <Tabs value={tab} onValueChange={(v) => setTab(v as keyof typeof TAB_FILTERS)}>
                <TabsList>
                    <TabsTrigger value="live">Đang/Sắp chạy</TabsTrigger>
                    <TabsTrigger value="draft">Nháp</TabsTrigger>
                    <TabsTrigger value="finished">Đã kết thúc</TabsTrigger>
                    <TabsTrigger value="all">Tất cả</TabsTrigger>
                </TabsList>

                <TabsContent value={tab}>
                    {isLoading ? (
                        <div className="space-y-2">
                            {Array.from({ length: 4 }).map((_, i) => (
                                <Skeleton key={i} className="h-12" />
                            ))}
                        </div>
                    ) : (
                        <AdminCampaignList campaigns={data ?? []} />
                    )}
                </TabsContent>
            </Tabs>
        </div>
    );
}
