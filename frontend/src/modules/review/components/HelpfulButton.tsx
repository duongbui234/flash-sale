'use client';

import { useState } from 'react';
import { ThumbsUp } from 'lucide-react';
import { useVoteReviewMutation } from '../hooks/useVoteReviewMutation';

interface Props {
    reviewId: string;
    productId: string;
    helpfulCount: number;
}

export function HelpfulButton({ reviewId, productId, helpfulCount }: Props) {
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
            className="inline-flex items-center gap-1.5 border border-haze bg-card px-3 py-1.5 text-xs text-ash hover:border-ink hover:text-ink disabled:opacity-50 transition-colors"
        >
            <ThumbsUp className="h-3 w-3" strokeWidth={1.5} />
            Hữu ích
            {count > 0 && (
                <span className="ml-0.5 font-mono tabular text-ink">{count}</span>
            )}
        </button>
    );
}
