'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ProtectedRoute, useAuthStore } from '@/modules/auth';
import { DashboardSidebar } from '@/shared/components/DashboardSidebar';

const DASHBOARD_ALLOWED_ROLES = ['ADMIN', 'SELLER'];

function DashboardGuard({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const user = useAuthStore((s) => s.user);
    const isInitializing = useAuthStore((s) => s.isInitializing);

    useEffect(() => {
        if (!isInitializing && user && !DASHBOARD_ALLOWED_ROLES.includes(user.role)) {
            router.replace('/');
        }
    }, [isInitializing, user, router]);

    if (isInitializing) return null;
    if (!user || !DASHBOARD_ALLOWED_ROLES.includes(user.role)) return null;

    return <>{children}</>;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    return (
        <ProtectedRoute>
            <DashboardGuard>
                <div className="flex min-h-screen bg-bone">
                    <DashboardSidebar />
                    <main className="flex-1 min-w-0 overflow-x-hidden">
                        {children}
                    </main>
                </div>
            </DashboardGuard>
        </ProtectedRoute>
    );
}
