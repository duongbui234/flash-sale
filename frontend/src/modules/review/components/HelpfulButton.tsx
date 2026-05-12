'use client';

import { useState } from 'react';
import { useVoteReviewMutation } from '../hooks/useVoteReviewMutation';

interface Props {
    reviewId: string;
    productId: string;
    helpfulCount: number;
}

export function HelpfulButton({ reviewId, productId, helpfulCount }: Props) {
    // Optimistic UX: bump count ngay tại client trước khi BE response.
    // useVoteReviewMutation cũng tự rollback list-cache nếu BE reject.
    const [count, setCount] = useState(helpfulCount);
    const vote = useVoteReviewMutation(productId);

    return (
        <button
            type="button"
            disabled={vote.isPending}
            onClick={() => {
                setCount((c) => c + 1);
                vote.mutate(reviewId);
            }}
            className="text-sm text-gray-500 hover:text-orange-500 disabled:opacity-60"
        >
            👍 Hữu ích ({count})
        </button>
    );
}
