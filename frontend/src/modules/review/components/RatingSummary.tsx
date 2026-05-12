'use client';

import type { ProductRating } from '../types/review.types';

const STARS = ['5', '4', '3', '2', '1'] as const;

export function RatingSummary({ rating }: { rating: ProductRating }) {
    // Tránh chia 0 khi product chưa có review nào.
    const total = rating.reviewCount || 1;
    const rounded = Math.round(rating.avgRating ?? 0);

    return (
        <div className="grid grid-cols-[auto_1fr] gap-6 items-center bg-white border rounded-2xl p-6">
            <div className="text-center">
                <div className="text-5xl font-bold text-orange-500">
                    {rating.avgRating != null ? Number(rating.avgRating).toFixed(1) : '—'}
                </div>
                <div className="text-yellow-400 text-xl">
                    {'★'.repeat(rounded)}
                    {'☆'.repeat(5 - rounded)}
                </div>
                <div className="text-sm text-gray-500">{rating.reviewCount} đánh giá</div>
            </div>
            <div className="space-y-1.5">
                {STARS.map((s) => {
                    const n = rating.starDistribution[s] ?? 0;
                    const pct = Math.round((n / total) * 100);
                    return (
                        <div key={s} className="flex items-center gap-2 text-sm">
                            <span className="w-4">{s}</span>
                            <span className="text-yellow-400">★</span>
                            <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-yellow-400 rounded-full"
                                    style={{ width: `${pct}%` }}
                                />
                            </div>
                            <span className="w-10 text-right text-gray-500">{n}</span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
