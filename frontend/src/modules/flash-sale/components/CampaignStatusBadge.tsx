import { cn } from '@/lib/utils';
import type { FlashSaleCampaignStatus } from '../types/flash-sale.types';

const VARIANTS: Record<
    FlashSaleCampaignStatus,
    { label: string; className: string; dot?: boolean }
> = {
    DRAFT: {
        label: 'Nháp',
        className: 'border-haze bg-haze-soft text-ash',
    },
    SCHEDULED: {
        label: 'Đã lên lịch',
        className: 'border-amber-glow/40 bg-amber-glow/10 text-amber-glow',
    },
    PRE_WARMING: {
        label: 'Đang khởi động',
        className: 'border-amber-glow/50 bg-amber-glow/15 text-amber-glow',
    },
    ACTIVE: {
        label: 'On air',
        className: 'border-ember bg-ember text-bone',
        dot: true,
    },
    ENDED: {
        label: 'Đã kết thúc',
        className: 'border-haze bg-bone text-ash',
    },
    CANCELLED: {
        label: 'Đã huỷ',
        className: 'border-rust/30 bg-rust/10 text-rust',
    },
};

export function CampaignStatusBadge({ status }: { status: FlashSaleCampaignStatus }) {
    const { label, className, dot } = VARIANTS[status];
    return (
        <span
            className={cn(
                'inline-flex items-center gap-1.5 border rounded-sm px-2 py-0.5 text-[10px] uppercase tracking-[0.18em] font-medium',
                className,
            )}
        >
            {dot && <span className="h-1.5 w-1.5 rounded-full bg-bone pulse-ember" />}
            {label}
        </span>
    );
}
