'use client';

import { useEffect, useRef } from 'react';
import { useAuthStore } from '../stores/auth.store';
import { rawClient } from '@/shared/lib/api';

function AuthInitializer() {
    const setAuth = useAuthStore((s) => s.setAuth);
    const setInitialized = useAuthStore((s) => s.setInitialized);
    const hasRun = useRef(false);

    useEffect(() => {
        if (hasRun.current) return;
        hasRun.current = true;

        const init = async () => {
            try {
                const res = await rawClient.post('/auth/refresh');
                const { accessToken, permissions } = res.data.data;
                const payload = JSON.parse(atob(accessToken.split('.')[1]));
                setAuth(
                    { id: payload.sub, role: payload.role, permissions },
                    accessToken,
                );
            } catch {
                setInitialized();
            }
        };

        init();
    }, [setAuth, setInitialized]);

    return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
    return (
        <>
            <AuthInitializer />
            {children}
        </>
    );
}
