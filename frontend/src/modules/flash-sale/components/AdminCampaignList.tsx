'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CampaignStatusBadge } from './CampaignStatusBadge';
import { CountdownTimer } from '@/components/flash-sale/CountdownTimer';
import { ROUTES } from '@/config/routes';
import type { FlashSaleCampaign } from '../types/flash-sale.types';

// ============================================================================
// AdminCampaignList — table view cho admin /dashboard/flash-sale.
// ============================================================================

interface AdminCampaignListProps {
    campaigns: FlashSaleCampaign[];
}

export function AdminCampaignList({ campaigns }: AdminCampaignListProps) {
    if (campaigns.length === 0) {
        return (
            <Card>
                <CardContent className="p-8 text-center text-sm text-muted-foreground">
                    Chưa có campaign nào.
                </CardContent>
            </Card>
        );
    }

    return (
        <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
                <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                        <th className="p-3">Tên</th>
                        <th className="p-3">Slug</th>
                        <th className="p-3">Trạng thái</th>
                        <th className="p-3">Bắt đầu</th>
                        <th className="p-3">Kết thúc</th>
                        <th className="p-3">Items</th>
                        <th className="p-3 text-right">Hành động</th>
                    </tr>
                </thead>
                <tbody>
                    {campaigns.map((c) => {
                        const isUpcoming = c.status === 'SCHEDULED' || c.status === 'PRE_WARMING';
                        return (
                            <tr key={c.id} className="border-b last:border-b-0">
                                <td className="p-3 font-medium">{c.name}</td>
                                <td className="p-3 font-mono text-xs text-muted-foreground">{c.slug}</td>
                                <td className="p-3">
                                    <CampaignStatusBadge status={c.status} />
                                </td>
                                <td className="p-3 text-xs">
                                    {new Date(c.startTime).toLocaleString('vi-VN')}
                                    {isUpcoming && (
                                        <div className="text-[10px] text-muted-foreground">
                                            <CountdownTimer target={c.startTime} showSeconds={false} />
                                        </div>
                                    )}
                                </td>
                                <td className="p-3 text-xs">{new Date(c.endTime).toLocaleString('vi-VN')}</td>
                                <td className="p-3">{c.items.length}</td>
                                <td className="p-3 text-right">
                                    <Link href={ROUTES.DASHBOARD.FLASH_SALE_DETAIL(c.id)}>
                                        <Button variant="ghost" size="sm">
                                            Chi tiết
                                        </Button>
                                    </Link>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}
