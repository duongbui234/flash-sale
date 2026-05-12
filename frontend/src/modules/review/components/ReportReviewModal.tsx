'use client';

import { useState } from 'react';
import { useReportReviewMutation } from '../hooks/useReportReviewMutation';

const REASONS = [
    { v: 'SPAM', label: 'Spam / quảng cáo' },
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
                onClick={() => setOpen(true)}
                className="text-xs text-gray-400 hover:text-red-500"
            >
                ⚐ Báo cáo
            </button>
            {open && (
                <div
                    className="fixed inset-0 z-50 grid place-items-center bg-black/40"
                    onClick={() => setOpen(false)}
                >
                    <div
                        className="bg-white p-5 rounded-lg w-[28rem] max-w-[90vw]"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <h3 className="font-semibold mb-3">Báo cáo đánh giá</h3>
                        <select
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            className="w-full border rounded p-2 mb-3"
                        >
                            {REASONS.map((r) => (
                                <option key={r.v} value={r.v}>
                                    {r.label}
                                </option>
                            ))}
                        </select>
                        <textarea
                            value={detail}
                            onChange={(e) => setDetail(e.target.value)}
                            rows={3}
                            maxLength={500}
                            placeholder="Chi tiết (tùy chọn)"
                            className="w-full border rounded p-2 mb-3"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => setOpen(false)}
                                className="px-3 py-1.5 border rounded"
                            >
                                Huỷ
                            </button>
                            <button
                                disabled={m.isPending}
                                onClick={() =>
                                    m.mutate(
                                        { reviewId, reason, detail: detail || undefined },
                                        { onSuccess: () => setOpen(false) },
                                    )
                                }
                                className="px-3 py-1.5 bg-red-500 text-white rounded disabled:opacity-60"
                            >
                                {m.isPending ? 'Đang gửi…' : 'Gửi báo cáo'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
