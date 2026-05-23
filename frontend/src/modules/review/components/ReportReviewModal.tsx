'use client';

import { useState } from 'react';
import { Flag, X, Loader2 } from 'lucide-react';
import { useReportReviewMutation } from '../hooks/useReportReviewMutation';
import { cn } from '@/lib/utils';

const REASONS = [
    { v: 'SPAM', label: 'Spam / Quảng cáo' },
    { v: 'OFFENSIVE', label: 'Ngôn ngữ phản cảm' },
    { v: 'OFFTOPIC', label: 'Không liên quan sản phẩm' },
    { v: 'FAKE', label: 'Nội dung giả mạo' },
    { v: 'OTHER', label: 'Khác' },
];

export function ReportReviewModal({ reviewId }: { reviewId: string }) {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState('SPAM');
    const [detail, setDetail] = useState('');
    const m = useReportReviewMutation();

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex items-center gap-1 text-[11px] text-ash hover:text-rust transition-colors"
                aria-label="Báo cáo đánh giá"
            >
                <Flag className="h-3 w-3" strokeWidth={1.5} />
                Báo cáo
            </button>
            {open && (
                <div
                    className="fixed inset-0 z-50 grid place-items-center bg-ink/40 px-4 py-8"
                    onClick={() => setOpen(false)}
                >
                    <div
                        className="w-[28rem] max-w-full border border-ink bg-bone shadow-xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <header className="flex items-center justify-between border-b border-haze px-6 py-4">
                            <h3 className="font-display text-xl text-ink tracking-tight">
                                Báo cáo đánh giá
                            </h3>
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                aria-label="Đóng"
                                className="inline-flex h-8 w-8 items-center justify-center text-ash hover:text-ink hover:bg-haze-soft transition-colors"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </header>

                        <div className="px-6 py-5 space-y-5">
                            <div className="space-y-2">
                                <p className="eyebrow text-ash">Lý do</p>
                                <div className="space-y-1.5">
                                    {REASONS.map((r) => (
                                        <button
                                            key={r.v}
                                            type="button"
                                            onClick={() => setReason(r.v)}
                                            className={cn(
                                                'flex w-full items-center justify-between border px-4 py-2.5 text-sm text-left transition-colors',
                                                reason === r.v
                                                    ? 'border-ink bg-ink text-bone'
                                                    : 'border-haze bg-card text-ink hover:border-ink/50',
                                            )}
                                        >
                                            {r.label}
                                            {reason === r.v && (
                                                <span className="text-xs">✓</span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-baseline justify-between">
                                    <p className="eyebrow text-ash">Chi tiết (tuỳ chọn)</p>
                                    <span className="text-[10px] tabular text-ash">
                                        {detail.length}/500
                                    </span>
                                </div>
                                <textarea
                                    value={detail}
                                    onChange={(e) => setDetail(e.target.value)}
                                    rows={3}
                                    maxLength={500}
                                    placeholder="Mô tả thêm về vấn đề bạn gặp phải…"
                                    className="w-full border border-haze bg-card px-3 py-2 text-sm text-ink placeholder:text-ash focus:outline-none focus:border-ink transition-colors leading-relaxed"
                                />
                            </div>
                        </div>

                        <footer className="flex items-center justify-end gap-3 border-t border-haze bg-bone px-6 py-4">
                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="px-4 py-2 text-[11px] font-medium tracking-[0.15em] uppercase text-ash hover:text-ink transition-colors"
                            >
                                Huỷ
                            </button>
                            <button
                                type="button"
                                disabled={m.isPending}
                                onClick={() =>
                                    m.mutate(
                                        { reviewId, reason, detail: detail || undefined },
                                        { onSuccess: () => setOpen(false) },
                                    )
                                }
                                className="inline-flex items-center gap-2 bg-rust px-5 py-2 text-[11px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust/90 transition-colors disabled:opacity-40"
                            >
                                {m.isPending && (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                )}
                                {m.isPending ? 'Đang gửi…' : 'Gửi báo cáo'}
                            </button>
                        </footer>
                    </div>
                </div>
            )}
        </>
    );
}
