'use client';

import { useEffect } from 'react';

/**
 * Global error boundary — fires when the root layout itself throws.
 * Cannot rely on Tailwind / globals.css being loaded; use inline styles
 * but echo the editorial palette (bone + ink + ash).
 */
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
            <body
                style={{
                    margin: 0,
                    fontFamily: 'Georgia, "Times New Roman", serif',
                    background: '#f5f1eb',
                    color: '#0f0f0f',
                }}
            >
                <div
                    style={{
                        minHeight: '100vh',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                    }}
                >
                    <div style={{ maxWidth: 480, textAlign: 'center' }}>
                        <p
                            style={{
                                fontFamily: 'system-ui, sans-serif',
                                fontSize: 11,
                                letterSpacing: '0.18em',
                                textTransform: 'uppercase',
                                color: '#5a5853',
                                margin: 0,
                            }}
                        >
                            Lỗi hệ thống
                        </p>
                        <h1
                            style={{
                                fontSize: 'clamp(2.25rem, 6vw, 3.5rem)',
                                fontWeight: 400,
                                color: '#0f0f0f',
                                margin: '12px 0 16px',
                                lineHeight: 1.05,
                                letterSpacing: '-0.025em',
                            }}
                        >
                            Trang đã ngừng phản hồi.
                        </h1>
                        <p
                            style={{
                                fontFamily: 'system-ui, sans-serif',
                                color: '#5a5853',
                                lineHeight: 1.6,
                                fontSize: 15,
                                marginBottom: 24,
                            }}
                        >
                            Ứng dụng gặp sự cố nghiêm trọng. Vui lòng tải lại trang hoặc liên hệ
                            hỗ trợ nếu tiếp tục gặp lỗi.
                        </p>
                        {error.digest && (
                            <p
                                style={{
                                    fontFamily: 'ui-monospace, "SFMono-Regular", monospace',
                                    fontSize: 11,
                                    color: '#5a5853',
                                    margin: '0 0 24px',
                                    fontVariantNumeric: 'tabular-nums',
                                }}
                            >
                                Mã lỗi · <span style={{ color: '#1f1f1f' }}>{error.digest}</span>
                            </p>
                        )}
                        <button
                            type="button"
                            onClick={reset}
                            style={{
                                fontFamily: 'system-ui, sans-serif',
                                padding: '14px 28px',
                                background: '#0f0f0f',
                                color: '#f5f1eb',
                                border: 'none',
                                fontSize: 12,
                                letterSpacing: '0.15em',
                                textTransform: 'uppercase',
                                fontWeight: 500,
                                cursor: 'pointer',
                            }}
                        >
                            Tải lại trang
                        </button>
                    </div>
                </div>
            </body>
        </html>
    );
}
