import { Badge } from '@/components/ui/badge';
import type { FlashSaleCampaignStatus } from '../types/flash-sale.types';

const VARIANTS: Record<FlashSaleCampaignStatus, { label: string; className: string }> = {
    DRAFT: { label: 'Nháp', className: 'bg-slate-200 text-slate-700' },
    SCHEDULED: { label: 'Đã lên lịch', className: 'bg-blue-100 text-blue-700' },
    PRE_WARMING: { label: 'Đang khởi động', className: 'bg-amber-100 text-amber-700' },
    ACTIVE: { label: 'Đang diễn ra', className: 'bg-emerald-100 text-emerald-700 animate-pulse' },
    ENDED: { label: 'Kết thúc', className: 'bg-slate-100 text-slate-500' },
    CANCELLED: { label: 'Đã huỷ', className: 'bg-red-100 text-red-700' },
};

export function CampaignStatusBadge({ status }: { status: FlashSaleCampaignStatus }) {
    const { label, className } = VARIANTS[status];
    return (
        <Badge variant="secondary" className={className}>
            {label}
        </Badge>
    );
}
