import Link from 'next/link';
import { ArrowUpRight, Flame } from 'lucide-react';
import { CountdownTimer } from '@/components/flash-sale/CountdownTimer';
import { ROUTES } from '@/config/routes';
import type { FlashSaleCampaign } from '../types/flash-sale.types';
import { CampaignStatusBadge } from './CampaignStatusBadge';

/**
 * Editorial+ember CampaignCard. The card itself stays on the editorial
 * chassis (bone background) but flips its accent to ember when the campaign
 * is ACTIVE — pulse glow + ember numerals.
 */
interface CampaignCardProps {
    campaign: FlashSaleCampaign;
}

export function CampaignCard({ campaign }: CampaignCardProps) {
    const isLive = campaign.status === 'ACTIVE';
    const isUpcoming =
        campaign.status === 'SCHEDULED' || campaign.status === 'PRE_WARMING';
    const isClickable = isLive || isUpcoming;
    const target = isLive ? campaign.endTime : campaign.startTime;
    const labelTime = isLive ? 'Kết thúc sau' : 'Bắt đầu sau';

    const totalAllocated = campaign.items.reduce((sum, i) => sum + i.allocatedStock, 0);
    const totalSold = campaign.items.reduce((sum, i) => sum + i.soldCount, 0);
    const soldPct = totalAllocated > 0 ? (totalSold / totalAllocated) * 100 : 0;

    const startDate = new Date(campaign.startTime);

    const inner = (
        <article
            className={
                'group lift relative flex h-full flex-col border bg-card p-5 transition-colors ' +
                (isLive
                    ? 'border-ember/60 hover:border-ember'
                    : 'border-haze hover:border-ink/40')
            }
        >
            <header className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                    {isLive && (
                        <Flame className="h-4 w-4 text-ember pulse-ember" strokeWidth={2.2} />
                    )}
                    <CampaignStatusBadge status={campaign.status} />
                </div>
                {isClickable && (
                    <ArrowUpRight className="h-4 w-4 text-ash transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink" />
                )}
            </header>

            <h3 className="mt-4 font-display text-2xl text-ink leading-tight tracking-tight line-clamp-2">
                {campaign.name}
            </h3>

            <p className="mt-2 font-mono tabular text-xs text-ash">
                {startDate.toLocaleString('vi-VN', {
                    weekday: 'short',
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                })}
            </p>

            {(isLive || isUpcoming) && (
                <div className="mt-4 space-y-1.5">
                    <p className="eyebrow text-ash">{labelTime}</p>
                    <CountdownTimer
                        target={target}
                        className={isLive ? 'text-ember' : 'text-ink'}
                    />
                </div>
            )}

            <div className="mt-auto pt-5 space-y-1.5">
                {totalAllocated > 0 && (
                    <>
                        <div className="relative h-1 w-full bg-haze-soft overflow-hidden">
                            <span
                                className={
                                    isLive
                                        ? 'absolute inset-y-0 left-0 bg-ember transition-[width] duration-500'
                                        : 'absolute inset-y-0 left-0 bg-ink transition-[width] duration-500'
                                }
                                style={{ width: `${Math.min(100, soldPct)}%` }}
                            />
                        </div>
                        <p className="flex items-center justify-between text-[11px] text-ash">
                            <span>
                                Đã bán{' '}
                                <span className="text-ink tabular">{totalSold}</span>/
                                <span className="tabular">{totalAllocated}</span>
                            </span>
                            <span className="tabular">{soldPct.toFixed(0)}%</span>
                        </p>
                    </>
                )}
                <p className="text-[11px] uppercase tracking-[0.15em] text-ash">
                    {campaign.items.length} sản phẩm trong phiên
                </p>
            </div>
        </article>
    );

    if (!isClickable) return inner;
    return <Link href={ROUTES.FLASH_SALE.DETAIL(campaign.slug)}>{inner}</Link>;
}
