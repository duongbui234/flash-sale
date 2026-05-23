import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { BrandMark, Container } from '@/shared/components/layout';

/**
 * (public) layout — auth flows.
 * Minimal editorial chassis: brand top-left, "back to storefront" link
 * top-right, generous whitespace, form pages render inside.
 */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
    return (
        <div className="min-h-screen bg-bone">
            <header className="border-b border-haze">
                <Container size="xl" className="flex h-16 md:h-[72px] items-center justify-between">
                    <BrandMark size="md" />
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2 text-sm text-ash hover:text-ink transition-colors"
                    >
                        <ArrowLeft className="h-4 w-4" />
                        Về trang chủ
                    </Link>
                </Container>
            </header>
            {children}
        </div>
    );
}
