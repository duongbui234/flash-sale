'use client';

import { useEffect } from 'react';

export default function GlobalError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        if (process.env.NODE_ENV !== 'production') {
            console.error('[Global Error Boundary]', error);
        }
    }, [error]);

    return (
        <html lang="vi">
            <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif' }}>
                <div
                    style={{
                        minHeight: '100vh',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                        background: '#f9fafb',
                    }}
                >
                    <div style={{ maxWidth: 420, textAlign: 'center' }}>
                        <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#111827', marginBottom: 8 }}>
                            Lỗi hệ thống
                        </h1>
                        <p style={{ color: '#4b5563', marginBottom: 24 }}>
                            Ứng dụng gặp sự cố nghiêm trọng. Vui lòng tải lại trang hoặc liên hệ hỗ trợ nếu
                            tiếp tục gặp lỗi.
                        </p>
                        {error.digest && (
                            <p style={{ fontSize: 12, color: '#9ca3af', marginBottom: 16, fontFamily: 'monospace' }}>
                                Mã lỗi: {error.digest}
                            </p>
                        )}
                        <button
                            type="button"
                            onClick={reset}
                            style={{
                                padding: '8px 16px',
                                background: '#2563eb',
                                color: 'white',
                                border: 'none',
                                borderRadius: 8,
                                fontWeight: 500,
                                cursor: 'pointer',
                            }}
                        >
                            Tải lại
                        </button>
                    </div>
                </div>
            </body>
        </html>
    );
}
