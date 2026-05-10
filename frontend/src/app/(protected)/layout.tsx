import Link from 'next/link';
import { Package } from 'lucide-react';
import { ProtectedRoute } from '@/modules/auth';
import { CartBadge } from '@/modules/cart';
import { NotificationBell } from '@/modules/notifications/components/NotificationBell';
import { NotificationSocketBridge } from '@/modules/notifications/components/NotificationSocketBridge';
import { ROUTES } from '@/config/routes';

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
    return (
        <ProtectedRoute>
            <NotificationSocketBridge />
            <header className="sticky top-0 z-40 bg-background border-b">
                <div className="max-w-[1200px] mx-auto px-4 h-12 flex items-center justify-end gap-4">
                    {/* Link "Đơn mua" đặt trước CartBadge để buyer truy cập nhanh từ mọi page protected. */}
                    <Link
                        href={ROUTES.ORDERS.LIST}
                        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                    >
                        <Package className="h-4 w-4" />
                        Đơn mua
                    </Link>
                    <NotificationBell />
                    <CartBadge />
                </div>
            </header>
            {children}
        </ProtectedRoute>
    );
}
