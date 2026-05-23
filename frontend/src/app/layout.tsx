import type { Metadata } from 'next';
import { Geist, Geist_Mono, Fraunces } from 'next/font/google';
import './globals.css';
import { AuthProvider } from '@/modules/auth';
import { QueryProvider } from '@/shared/lib/query/query-provider';
import { SocketProvider } from '@/modules/realtime';
import { Toaster } from 'sonner';

const geistSans = Geist({
    variable: '--font-geist-sans',
    subsets: ['latin'],
    display: 'swap',
});

const geistMono = Geist_Mono({
    variable: '--font-geist-mono',
    subsets: ['latin'],
    display: 'swap',
});

// Editorial display serif — variable axis for optical sizing + soft to hard.
const fraunces = Fraunces({
    variable: '--font-fraunces',
    subsets: ['latin'],
    display: 'swap',
    axes: ['SOFT', 'opsz'],
});

export const metadata: Metadata = {
    title: 'Lửa — Flash Sale Marketplace',
    description:
        'Một bộ sưu tập có chọn lọc, được bán theo giờ. Đăng ký để không bỏ lỡ phiên flash sale tiếp theo.',
};

export default function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <html lang="vi" suppressHydrationWarning>
            <body
                className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} antialiased bg-background text-foreground min-h-screen`}
            >
                <QueryProvider>
                    <AuthProvider>
                        <SocketProvider>{children}</SocketProvider>
                    </AuthProvider>
                </QueryProvider>
                <Toaster richColors position="top-center" closeButton />
            </body>
        </html>
    );
}
