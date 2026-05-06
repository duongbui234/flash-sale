'use client';

import { useCampaignsQuery } from '@/modules/flash-sale';
import { CampaignCard } from '@/modules/flash-sale/components/CampaignCard';
import { Skeleton } from '@/components/ui/skeleton';

export default function FlashSaleListPage() {
    const { data, isLoading, error } = useCampaignsQuery({});

    return (
        <div className="mx-auto max-w-6xl px-4 py-6">
            <header className="mb-6">
                <h1 className="text-2xl font-bold">⚡ Flash Sale</h1>
                <p className="text-sm text-muted-foreground">
                    Săn deal sốc với giá cực tốt — số lượng có hạn, giới hạn thời gian.
                </p>
            </header>

            {isLoading && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, i) => (
                        <Skeleton key={i} className="h-36" />
                    ))}
                </div>
            )}

            {error && (
                <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                    Không tải được danh sách Flash Sale. Vui lòng thử lại.
                </div>
            )}

            {data && data.length === 0 && (
                <div className="rounded-md border bg-muted/30 p-8 text-center text-sm text-muted-foreground">
                    Chưa có chiến dịch Flash Sale nào đang diễn ra hoặc sắp tới.
                </div>
            )}

            {data && data.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {data.map((campaign) => (
                        <CampaignCard key={campaign.id} campaign={campaign} />
                    ))}
                </div>
            )}
        </div>
    );
}
