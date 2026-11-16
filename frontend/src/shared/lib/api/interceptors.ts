import { apiClient, rawClient } from './client';
import { ROUTES } from '@/config/routes';

import type { AppPermission } from '@flash-sale/shared-types';
import { useAuthStore } from '@/modules/auth/stores/auth.store';

// Phase 16 — CSRF double-submit cookie pattern.
// Backend issues `XSRF-TOKEN` cookie (non-HttpOnly) on login/register/refresh.
// Mutations (POST/PUT/PATCH/DELETE) must echo the cookie value via `X-XSRF-TOKEN`
// header. CsrfGuard rejects mismatch/missing with 403.
const CSRF_COOKIE = 'XSRF-TOKEN';
const CSRF_HEADER = 'X-XSRF-TOKEN';
const MUTATION_METHODS = new Set(['post', 'put', 'patch', 'delete']);
const CSRF_COOKIE_REGEX = new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([^;]+)`);

function readCsrfToken(): string | undefined {
    if (typeof document === 'undefined') return undefined; // SSR safety
    const match = document.cookie.match(CSRF_COOKIE_REGEX);
    return match?.[1];
}

// ─── Request Interceptor ────────────────────────────────────────────
apiClient.interceptors.request.use(
    (config) => {
        const token = useAuthStore.getState().accessToken;
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }

        const method = (config.method ?? 'get').toLowerCase();
        if (MUTATION_METHODS.has(method)) {
            const xsrf = readCsrfToken();
            if (xsrf) {
                config.headers[CSRF_HEADER] = xsrf;
            }
        }

        return config;
    },
    (error) => Promise.reject(error),
);

// ─── Response Interceptor ───────────────────────────────────────────
let isRefreshing = false;
let failedQueue: Array<{ resolve: (token: string | null) => void; reject: (error: unknown) => void }> = [];

const processQueue = (error: unknown, token: string | null) => {
    failedQueue.forEach((promise) => {
        if (error) promise.reject(error);
        else promise.resolve(token);
    });
    failedQueue = [];
};

apiClient.interceptors.response.use(
    (response) => response.data, // Unwrap: response.data.data → response.data
    async (error) => {
        const originalRequest = error.config;

        if (error.response?.status === 401 && !originalRequest._retry) {
            if (isRefreshing) {
                return new Promise<string | null>((resolve, reject) => {
                    failedQueue.push({ resolve, reject });
                }).then((token) => {
                    originalRequest.headers.Authorization = `Bearer ${token}`;
                    return apiClient(originalRequest);
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                const res = await rawClient.post<{ data: { accessToken: string; permissions: AppPermission[] } }>('/auth/refresh');
                const { accessToken, permissions } = res.data.data;
                const payload = JSON.parse(atob(accessToken.split('.')[1]));

                useAuthStore.getState().setAuth(
                    { id: payload.sub, role: payload.role, permissions },
                    accessToken,
                );

                processQueue(null, accessToken);
                originalRequest.headers.Authorization = `Bearer ${accessToken}`;
                return apiClient(originalRequest);
            } catch (refreshError) {
                processQueue(refreshError, null);
                useAuthStore.getState().clearAuth();
                window.location.href = ROUTES.AUTH.LOGIN;
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    },
);
