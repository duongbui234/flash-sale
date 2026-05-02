import { ProtectedRoute } from '@/modules/auth';
import { CartBadge } from '@/modules/cart';

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
    return (
        <ProtectedRoute>
            <header className="sticky top-0 z-40 bg-background border-b">
                <div className="max-w-[1200px] mx-auto px-4 h-12 flex items-center justify-end">
                    <CartBadge />
                </div>
            </header>
            {children}
        </ProtectedRoute>
    );
}
