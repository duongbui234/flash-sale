import { Suspense } from 'react';
import Link from 'next/link';
import { Package, Ticket } from 'lucide-react';
import { ProtectedRoute } from '@/modules/auth';
import { CartBadge } from '@/modules/cart';
import { NotificationBell } from '@/modules/notifications/components/NotificationBell';
import { NotificationSocketBridge } from '@/modules/notifications/components/NotificationSocketBridge';
import { SearchBar } from '@/modules/search';
import { ROUTES } from '@/config/routes';

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
    return (
        <ProtectedRoute>
            <NotificationSocketBridge />
            <header className="sticky top-0 z-40 bg-background border-b">
                <div className="max-w-[1200px] mx-auto px-4 h-14 flex items-center gap-4">
                    {/* Phase 11 — global search bar; flex-1 wrapper để bar co dãn theo viewport. */}
                    <div className="flex-1 min-w-0">
                        {/* SearchBar dùng useRouter, chỉ chạy client — wrap Suspense để
                            tránh CSR-bailout warning của Next khi prerender layout. */}
                        <Suspense fallback={null}>
                            <SearchBar />
                        </Suspense>
                    </div>
                    {/* Link "Đơn mua" đặt trước CartBadge để buyer truy cập nhanh từ mọi page protected. */}
                    <Link
                        href={ROUTES.ORDERS.LIST}
                        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                    >
                        <Package className="h-4 w-4" />
                        Đơn mua
                    </Link>
                    {/* Phase 12 — link Voucher Hub, mirror style với "Đơn mua". */}
                    <Link
                        href="/vouchers"
                        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                    >
                        <Ticket className="h-4 w-4" />
                        Voucher
                    </Link>
                    <NotificationBell />
                    <CartBadge />
                </div>
            </header>
            {children}
        </ProtectedRoute>
    );
}
