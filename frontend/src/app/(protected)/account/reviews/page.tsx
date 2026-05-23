'use client';

import { Container } from '@/shared/components/layout';
import { useMyReviewsQuery, ReviewCard } from '@/modules/review';

export default function MyReviewsPage() {
    const q = useMyReviewsQuery();
    const items = q.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="md" className="py-10 md:py-14">
                    <p className="eyebrow">Tài khoản · Đánh giá</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Đánh giá của bạn
                    </h1>
                </Container>
            </section>

            <Container size="md" className="py-10 space-y-3">
                {items.length === 0 && !q.isLoading ? (
                    <div className="border border-haze bg-card py-20 text-center">
                        <p className="font-display text-2xl text-ink mb-2">Chưa có đánh giá</p>
                        <p className="text-sm text-ash">
                            Sau khi nhận hàng, bạn có thể viết đánh giá cho từng sản phẩm.
                        </p>
                    </div>
                ) : (
                    items.map((r) => (
                        <ReviewCard key={r.id} review={r} productId={r.productId} />
                    ))
                )}

                {q.hasNextPage && (
                    <div className="mt-8 flex justify-center">
                        <button
                            onClick={() => q.fetchNextPage()}
                            disabled={q.isFetchingNextPage}
                            className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                        >
                            {q.isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                        </button>
                    </div>
                )}
            </Container>
        </div>
    );
}
