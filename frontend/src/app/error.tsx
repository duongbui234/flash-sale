'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Container } from '@/shared/components/layout';

export default function Error({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        if (process.env.NODE_ENV !== 'production') {
            console.error('[App Error Boundary]', error);
        }
    }, [error]);

    return (
        <div className="min-h-screen bg-bone flex items-center justify-center">
            <Container size="md" className="text-center py-20">
                <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-rust/15">
                    <AlertTriangle className="h-6 w-6 text-rust" strokeWidth={1.5} />
                </div>
                <p className="eyebrow mt-8 text-rust">Có lỗi xảy ra</p>
                <h1 className="mt-4 font-display text-4xl md:text-5xl tracking-tight text-ink">
                    Một sự cố nhỏ.
                </h1>
                <p className="mt-4 max-w-md mx-auto text-base leading-relaxed text-ash">
                    Rất tiếc, hệ thống gặp sự cố khi xử lý yêu cầu của bạn. Hãy thử lại,
                    hoặc quay về trang chủ.
                </p>
                {error.digest && (
                    <p className="mt-6 font-mono tabular text-[11px] text-ash">
                        Mã lỗi · <span className="text-ink/80">{error.digest}</span>
                    </p>
                )}
                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                    <button
                        type="button"
                        onClick={reset}
                        className="group inline-flex items-center gap-2 bg-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                    >
                        <RotateCcw className="h-4 w-4" />
                        Thử lại
                    </button>
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2 border border-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                    >
                        Về trang chủ
                    </Link>
                </div>
            </Container>
        </div>
    );
}
