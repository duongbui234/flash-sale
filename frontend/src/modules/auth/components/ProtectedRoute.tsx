'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '../stores/auth.store';
import { ROUTES } from '@/config/routes';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const isInitializing = useAuthStore((s) => s.isInitializing);

    useEffect(() => {
        // Only redirect AFTER initialization is complete
        if (!isInitializing && !isAuthenticated) {
            router.push(ROUTES.AUTH.LOGIN);
        }
    }, [isInitializing, isAuthenticated, router]);

    // Still loading — show nothing (or a spinner)
    if (isInitializing) return null;

    // Done loading but not authenticated — will redirect via useEffect
    if (!isAuthenticated) return null;

    return <>{children}</>;
}
