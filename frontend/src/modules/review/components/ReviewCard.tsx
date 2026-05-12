'use client';

import Image from 'next/image';
import type { Review } from '../types/review.types';
import { HelpfulButton } from './HelpfulButton';
import { ReportReviewModal } from './ReportReviewModal';

interface Props {
    review: Review;
    productId: string;
}

export function ReviewCard({ review, productId }: Props) {
    return (
        <article className="border-b py-4 last:border-0">
            <header className="flex items-center justify-between mb-2">
                <div>
                    <div className="text-yellow-400">
                        {'★'.repeat(review.rating)}
                        {'☆'.repeat(5 - review.rating)}
                    </div>
                    <div className="text-xs text-gray-500">
                        {new Date(review.createdAt).toLocaleDateString('vi-VN')}
                        {review.isVerified && (
                            <span className="ml-2 text-emerald-600">✓ Đã mua hàng</span>
                        )}
                        {review.editedAt && <span className="ml-2 text-gray-400">(đã sửa)</span>}
                    </div>
                </div>
                <ReportReviewModal reviewId={review.id} />
            </header>

            {review.comment && (
                <p className="text-gray-800 whitespace-pre-line mb-3">{review.comment}</p>
            )}

            {review.images.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-3">
                    {review.images.map((src) => (
                        <Image
                            key={src}
                            src={src}
                            alt=""
                            width={88}
                            height={88}
                            className="rounded object-cover"
                            unoptimized
                        />
                    ))}
                </div>
            )}

            {review.videoUrl && (
                <video controls src={review.videoUrl} className="w-full max-w-sm rounded mb-3" />
            )}

            {review.sellerReply && (
                <div className="bg-gray-50 border-l-4 border-orange-400 px-3 py-2 mb-3 text-sm">
                    <div className="font-semibold mb-0.5">Phản hồi của shop</div>
                    <div className="text-gray-700 whitespace-pre-line">{review.sellerReply}</div>
                </div>
            )}

            <HelpfulButton
                reviewId={review.id}
                productId={productId}
                helpfulCount={review.helpfulCount}
            />
        </article>
    );
}
