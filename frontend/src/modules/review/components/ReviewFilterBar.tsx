'use client';

import { cn } from '@/lib/utils';
import type { ReviewFilter, ReviewSort } from '../types/review.types';

const SORTS: { v: ReviewSort; label: string }[] = [
    { v: 'recent', label: 'Mới nhất' },
    { v: 'helpful', label: 'Hữu ích' },
    { v: 'highest', label: 'Cao nhất' },
    { v: 'lowest', label: 'Thấp nhất' },
];

const RATINGS: { v: number | undefined; label: string }[] = [
    { v: undefined, label: 'Tất cả' },
    { v: 5, label: '5 ★' },
    { v: 4, label: '4 ★' },
    { v: 3, label: '3 ★' },
    { v: 2, label: '2 ★' },
    { v: 1, label: '1 ★' },
];

export function ReviewFilterBar({
    value,
    onChange,
}: {
    value: ReviewFilter;
    onChange: (v: ReviewFilter) => void;
}) {
    return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-3 py-4 border-b border-haze">
            {RATINGS.map((r) => {
                const isActive = value.rating === r.v;
                return (
                    <button
                        key={String(r.v ?? 'all')}
                        type="button"
                        onClick={() => onChange({ ...value, rating: r.v })}
                        className={cn(
                            'inline-flex items-center border px-3.5 py-1.5 text-xs transition-colors',
                            isActive
                                ? 'border-ink bg-ink text-bone'
                                : 'border-haze bg-card text-ink hover:border-ink',
                        )}
                    >
                        {r.label}
                    </button>
                );
            })}

            <label className="ml-auto flex items-center gap-2 text-xs text-ash">
                <input
                    type="checkbox"
                    checked={!!value.hasMedia}
                    onChange={(e) =>
                        onChange({ ...value, hasMedia: e.target.checked || undefined })
                    }
                    className="accent-ink"
                />
                Có ảnh / video
            </label>

            <label className="flex items-center gap-2">
                <span className="text-[10px] uppercase tracking-[0.18em] text-ash">
                    Sắp xếp
                </span>
                <select
                    value={value.sort ?? 'recent'}
                    onChange={(e) =>
                        onChange({ ...value, sort: e.target.value as ReviewSort })
                    }
                    className="border-b border-ink bg-transparent py-1 text-sm text-ink focus:outline-none"
                >
                    {SORTS.map((s) => (
                        <option key={s.v} value={s.v}>
                            {s.label}
                        </option>
                    ))}
                </select>
            </label>
        </div>
    );
}
