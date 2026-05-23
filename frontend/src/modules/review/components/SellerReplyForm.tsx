'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useSellerReplyMutation } from '../hooks/useSellerReplyMutation';

export function SellerReplyForm({
    reviewId,
    onDone,
}: {
    reviewId: string;
    onDone?: () => void;
}) {
    const [reply, setReply] = useState('');
    const m = useSellerReplyMutation();

    return (
        <div className="mt-3 border border-haze bg-bone p-4">
            <p className="eyebrow text-ash mb-2">Phản hồi của shop</p>
            <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Viết phản hồi của shop cho khách hàng…"
                className="w-full border border-haze bg-card px-3 py-2 text-sm text-ink placeholder:text-ash focus:outline-none focus:border-ink transition-colors leading-relaxed"
            />
            <div className="mt-3 flex items-baseline justify-between">
                <span className="text-[10px] tabular text-ash">{reply.length}/1000</span>
                <button
                    type="button"
                    disabled={m.isPending || reply.trim().length < 1}
                    onClick={() =>
                        m.mutate({ id: reviewId, reply }, { onSuccess: onDone })
                    }
                    className="inline-flex items-center gap-2 bg-ink px-4 py-2 text-[11px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                >
                    {m.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {m.isPending ? 'Đang gửi…' : 'Gửi phản hồi'}
                </button>
            </div>
        </div>
    );
}
