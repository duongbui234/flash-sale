'use client';

import Image from 'next/image';
import type { Review } from '../types/review.types';
import { Stars } from './Stars';
import { HelpfulButton } from './HelpfulButton';
import { ReportReviewModal } from './ReportReviewModal';

interface Props {
    review: Review;
    productId: string;
}

export function ReviewCard({ review, productId }: Props) {
    const date = new Date(review.createdAt).toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
    });

    return (
        <article className="border-b border-haze py-7 last:border-0">
            <header className="flex items-start justify-between gap-3 mb-3">
                <div className="space-y-2">
                    <Stars value={review.rating} size={14} />
                    <p className="flex items-center gap-2 text-xs text-ash tabular">
                        <span>{date}</span>
                        {review.isVerified && (
                            <>
                                <span className="text-ash/40">·</span>
                                <span className="inline-flex items-center gap-1 text-moss">
                                    Đã mua hàng
                                </span>
                            </>
                        )}
                        {review.editedAt && (
                            <>
                                <span className="text-ash/40">·</span>
                                <span className="italic">đã sửa</span>
                            </>
                        )}
                    </p>
                </div>
                <ReportReviewModal reviewId={review.id} />
            </header>

            {review.comment && (
                <p className="mt-3 text-[15px] leading-relaxed text-ink whitespace-pre-line">
                    {review.comment}
                </p>
            )}

            {review.images.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                    {review.images.map((src) => (
                        <Image
                            key={src}
                            src={src}
                            alt=""
                            width={88}
                            height={88}
                            className="object-cover border border-haze"
                            unoptimized
                        />
                    ))}
                </div>
            )}

            {review.videoUrl && (
                <video
                    controls
                    src={review.videoUrl}
                    className="mt-4 w-full max-w-sm border border-haze"
                />
            )}

            {review.sellerReply && (
                <div className="mt-5 border-l-2 border-ember bg-ember-soft/30 px-4 py-3">
                    <p className="eyebrow text-rust mb-1.5">Phản hồi từ shop</p>
                    <p className="text-sm leading-relaxed text-ink whitespace-pre-line">
                        {review.sellerReply}
                    </p>
                </div>
            )}

            <div className="mt-5">
                <HelpfulButton
                    reviewId={review.id}
                    productId={productId}
                    helpfulCount={review.helpfulCount}
                />
            </div>
        </article>
    );
}
