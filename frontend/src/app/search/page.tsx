import { Suspense } from 'react';
import { SearchPage } from '@/modules/search';
import { SearchBar } from '@/modules/search';

// Suspense bao quanh SearchPage là bắt buộc — useSearchParams() cần Suspense
// boundary trong Next 15 (https://nextjs.org/docs/messages/missing-suspense-with-csr-bailout).
export default function Page() {
    return (
        <div className="min-h-screen bg-gray-50">
            {/* SearchBar in-page (public route, không có protected layout header).
                Sticky để user re-query mà không cần scroll. */}
            <header className="sticky top-0 z-40 border-b bg-white">
                <div className="mx-auto flex max-w-7xl items-center px-4 py-3">
                    <Suspense fallback={null}>
                        <SearchBar />
                    </Suspense>
                </div>
            </header>
            <Suspense
                fallback={<div className="mx-auto max-w-7xl p-8 text-gray-500">Đang tải…</div>}
            >
                <SearchPage />
            </Suspense>
        </div>
    );
}
