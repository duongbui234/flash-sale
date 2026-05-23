'use client';

import type { ProductRating } from '../types/review.types';
import { Stars } from './Stars';

const STARS = ['5', '4', '3', '2', '1'] as const;

export function RatingSummary({ rating }: { rating: ProductRating }) {
    const total = rating.reviewCount || 1;
    const avg = rating.avgRating != null ? Number(rating.avgRating) : 0;
    const rounded = Math.round(avg);

    return (
        <section className="border border-haze bg-card">
            <div className="grid gap-8 p-6 md:p-8 md:grid-cols-[auto_1fr] md:items-center md:gap-10">
                <div className="text-center md:text-left md:border-r md:border-haze md:pr-10">
                    <div className="font-display tabular text-6xl md:text-7xl text-ink leading-none">
                        {rating.avgRating != null ? avg.toFixed(1) : '—'}
                    </div>
                    <div className="mt-3 flex justify-center md:justify-start">
                        <Stars value={rounded} size={18} />
                    </div>
                    <p className="mt-2 text-xs uppercase tracking-[0.15em] text-ash">
                        {rating.reviewCount} đánh giá
                    </p>
                </div>

                <div className="space-y-2.5">
                    {STARS.map((s) => {
                        const n = rating.starDistribution[s] ?? 0;
                        const pct = Math.round((n / total) * 100);
                        return (
                            <div
                                key={s}
                                className="grid grid-cols-[auto_1fr_auto] items-center gap-3 text-sm"
                            >
                                <span className="flex items-center gap-1 text-ash w-8 tabular">
                                    {s}
                                    <span className="text-amber-glow">★</span>
                                </span>
                                <div className="h-1.5 w-full bg-haze-soft overflow-hidden">
                                    <div
                                        className="h-full bg-amber-glow transition-[width] duration-500"
                                        style={{ width: `${pct}%` }}
                                    />
                                </div>
                                <span className="text-xs text-ash tabular w-12 text-right">
                                    {n}{' '}
                                    <span className="text-ash/60">({pct}%)</span>
                                </span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}
