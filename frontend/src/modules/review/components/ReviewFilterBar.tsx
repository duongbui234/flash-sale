'use client';

import type { ReviewFilter, ReviewSort } from '../types/review.types';

const SORTS: { v: ReviewSort; label: string }[] = [
    { v: 'recent', label: 'Mới nhất' },
    { v: 'helpful', label: 'Hữu ích' },
    { v: 'highest', label: 'Cao nhất' },
    { v: 'lowest', label: 'Thấp nhất' },
];

export function ReviewFilterBar({
    value,
    onChange,
}: {
    value: ReviewFilter;
    onChange: (v: ReviewFilter) => void;
}) {
    return (
        <div className="flex flex-wrap gap-2 py-3 border-b">
            <button
                onClick={() => onChange({ ...value, rating: undefined })}
                className={`px-3 py-1 rounded-full border text-sm ${
                    !value.rating ? 'bg-orange-500 text-white border-orange-500' : 'bg-white'
                }`}
            >
                Tất cả
            </button>
            {[5, 4, 3, 2, 1].map((r) => (
                <button
                    key={r}
                    onClick={() => onChange({ ...value, rating: r })}
                    className={`px-3 py-1 rounded-full border text-sm ${
                        value.rating === r ? 'bg-orange-500 text-white border-orange-500' : 'bg-white'
                    }`}
                >
                    {r}★
                </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-sm">
                <input
                    type="checkbox"
                    checked={!!value.hasMedia}
                    onChange={(e) =>
                        onChange({ ...value, hasMedia: e.target.checked || undefined })
                    }
                />
                Có ảnh/video
            </label>
            <select
                value={value.sort ?? 'recent'}
                onChange={(e) => onChange({ ...value, sort: e.target.value as ReviewSort })}
                className="border rounded px-2 py-1 text-sm"
            >
                {SORTS.map((s) => (
                    <option key={s.v} value={s.v}>
                        {s.label}
                    </option>
                ))}
            </select>
        </div>
    );
}
