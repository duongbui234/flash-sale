'use client';

import { useState } from 'react';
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
        <div className="bg-gray-50 border rounded p-3">
            <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                rows={2}
                maxLength={1000}
                placeholder="Viết phản hồi cho khách hàng..."
                className="w-full border rounded p-2 text-sm"
            />
            <div className="flex justify-end gap-2 mt-2">
                <button
                    disabled={m.isPending || reply.length < 1}
                    onClick={() => m.mutate({ id: reviewId, reply }, { onSuccess: onDone })}
                    className="px-3 py-1.5 bg-orange-500 text-white rounded text-sm disabled:opacity-60"
                >
                    {m.isPending ? 'Đang gửi…' : 'Gửi phản hồi'}
                </button>
            </div>
        </div>
    );
}
