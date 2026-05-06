import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { CountdownTimer } from '@/components/flash-sale/CountdownTimer';
import { ROUTES } from '@/config/routes';
import type { FlashSaleCampaign } from '../types/flash-sale.types';
import { CampaignStatusBadge } from './CampaignStatusBadge';

// ============================================================================
// CampaignCard — hiển thị 1 campaign trong list buyer.
//
// Theo status:
//   - SCHEDULED / PRE_WARMING → countdown tới startTime
//   - ACTIVE → countdown tới endTime + label "Đang diễn ra"
//   - ENDED / CANCELLED → label, không click
// ============================================================================

interface CampaignCardProps {
    campaign: FlashSaleCampaign;
}

export function CampaignCard({ campaign }: CampaignCardProps) {
    const isLive = campaign.status === 'ACTIVE';
    const isUpcoming = campaign.status === 'SCHEDULED' || campaign.status === 'PRE_WARMING';
    const isClickable = isLive || isUpcoming;
    const target = isLive ? campaign.endTime : campaign.startTime;
    const labelTime = isLive ? 'Kết thúc sau' : 'Bắt đầu sau';

    const totalAllocated = campaign.items.reduce((sum, i) => sum + i.allocatedStock, 0);
    const totalSold = campaign.items.reduce((sum, i) => sum + i.soldCount, 0);

    const inner = (
        <Card className="h-full transition hover:shadow-md">
            <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold leading-snug">{campaign.name}</h3>
                    <CampaignStatusBadge status={campaign.status} />
                </div>
                {(isLive || isUpcoming) && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{labelTime}:</span>
                        <CountdownTimer target={target} className="text-foreground" />
                    </div>
                )}
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{campaign.items.length} sản phẩm</span>
                    {totalAllocated > 0 && (
                        <span>
                            Đã bán {totalSold}/{totalAllocated}
                        </span>
                    )}
                </div>
            </CardContent>
        </Card>
    );

    if (!isClickable) return inner;
    return <Link href={ROUTES.FLASH_SALE.DETAIL(campaign.slug)}>{inner}</Link>;
}
