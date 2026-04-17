'use client';

import { useEffect } from 'react';
import Link from 'next/link';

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
        <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
            <div className="max-w-md w-full text-center">
                <div className="mb-6">
                    <div className="mx-auto w-16 h-16 rounded-full bg-red-100 flex items-center justify-center">
                        <span className="text-3xl" aria-hidden>
                            ⚠️
                        </span>
                    </div>
                </div>
                <h1 className="text-2xl font-bold text-gray-900 mb-2">Có lỗi xảy ra</h1>
                <p className="text-gray-600 mb-6">
                    Rất tiếc, hệ thống gặp sự cố khi xử lý yêu cầu của bạn. Vui lòng thử lại.
                </p>
                {error.digest && (
                    <p className="text-xs text-gray-400 mb-4 font-mono">Mã lỗi: {error.digest}</p>
                )}
                <div className="flex gap-3 justify-center">
                    <button
                        type="button"
                        onClick={reset}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors"
                    >
                        Thử lại
                    </button>
                    <Link
                        href="/"
                        className="px-4 py-2 border border-gray-300 hover:bg-gray-100 text-gray-700 rounded-lg font-medium transition-colors"
                    >
                        Về trang chủ
                    </Link>
                </div>
            </div>
        </div>
    );
}
