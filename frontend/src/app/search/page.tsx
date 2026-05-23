import { Suspense } from 'react';
import { SearchPage } from '@/modules/search';
import { Footer, PromoStrip, StorefrontHeader } from '@/shared/components/layout';

// Suspense bao quanh SearchPage là bắt buộc — useSearchParams() cần Suspense
// boundary trong Next 15.
export default function Page() {
    return (
        <>
            <PromoStrip />
            <StorefrontHeader />
            <main className="min-h-[60vh]">
                <Suspense
                    fallback={
                        <div className="mx-auto max-w-6xl px-6 py-20 text-ash">
                            Đang tải kết quả tìm kiếm…
                        </div>
                    }
                >
                    <SearchPage />
                </Suspense>
            </main>
            <Footer />
        </>
    );
}
