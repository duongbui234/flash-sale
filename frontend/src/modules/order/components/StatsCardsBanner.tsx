'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Package, Clock, Truck } from 'lucide-react';
import { useSellerStatsQuery } from '../hooks/useSellerStatsQuery';

/**
 * Banner 3 cards trên đầu /dashboard/orders: Cần xác nhận / Đang xử lý / Đang giao 7 ngày.
 * Live update sau confirm/ship/cancel actions qua invalidate sellerStatsKeys.stats.
 * Silent error fallback (return null) — banner là phụ trợ, không nên chặn page chính.
 */
export function StatsCardsBanner() {
    const { data, isLoading, isError } = useSellerStatsQuery();

    if (isLoading) {
        return (
            <div className="grid grid-cols-3 gap-3 mb-4">
                {[...Array(3)].map((_, i) => (
                    <Skeleton key={i} className="h-20" />
                ))}
            </div>
        );
    }
    // Lỗi hoặc chưa có data → ẩn banner để không phá layout page.
    if (isError || !data) return null;

    const cards = [
        { label: 'Cần xác nhận', value: data.paid, Icon: Package, color: 'text-orange-600' },
        { label: 'Đang xử lý', value: data.processing, Icon: Clock, color: 'text-blue-600' },
        { label: 'Đang giao (7 ngày)', value: data.shipped7d, Icon: Truck, color: 'text-purple-600' },
    ];

    return (
        <div className="grid grid-cols-3 gap-3 mb-4">
            {cards.map(({ label, value, Icon, color }) => (
                <Card key={label}>
                    <CardContent className="p-4 flex items-center gap-3">
                        <Icon className={`h-8 w-8 ${color}`} />
                        <div>
                            <p className="text-xs text-muted-foreground">{label}</p>
                            <p className="text-2xl font-bold">{value}</p>
                        </div>
                    </CardContent>
                </Card>
            ))}
        </div>
    );
}
