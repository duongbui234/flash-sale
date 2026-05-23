import { ProtectedRoute } from '@/modules/auth';
import { NotificationSocketBridge } from '@/modules/notifications/components/NotificationSocketBridge';
import { Footer, PromoStrip, StorefrontHeader } from '@/shared/components/layout';

export default function ProtectedLayout({ children }: { children: React.ReactNode }) {
    return (
        <ProtectedRoute>
            <NotificationSocketBridge />
            <PromoStrip />
            <StorefrontHeader />
            <main className="min-h-[calc(100vh-200px)]">{children}</main>
            <Footer />
        </ProtectedRoute>
    );
}
