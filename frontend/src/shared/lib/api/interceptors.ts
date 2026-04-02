import { apiClient, rawClient } from './client';
import { ROUTES } from '@/config/routes';

// Lazy import để tránh circular dependency
// auth.store import apiClient → apiClient import auth.store = circular!
const getAuthStore = () => require('@/modules/auth/stores/auth.store').useAuthStore;

// ─── Request Interceptor ────────────────────────────────────────────
apiClient.interceptors.request.use(
    (config) => {
        const token = getAuthStore().getState().accessToken;
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => Promise.reject(error),
);

// ─── Response Interceptor ───────────────────────────────────────────
let isRefreshing = false;
let failedQueue: Array<{ resolve: Function; reject: Function }> = [];

const processQueue = (error: any, token: string | null) => {
    failedQueue.forEach((promise) => {
        error ? promise.reject(error) : promise.resolve(token);
    });
    failedQueue = [];
};

apiClient.interceptors.response.use(
    (response) => response.data, // Unwrap: response.data.data → response.data
    async (error) => {
        const originalRequest = error.config;

        if (error.response?.status === 401 && !originalRequest._retry) {
            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    failedQueue.push({ resolve, reject });
                }).then((token) => {
                    originalRequest.headers.Authorization = `Bearer ${token}`;
                    return apiClient(originalRequest);
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                const res = await rawClient.post<{ data: { accessToken: string; permissions: string[] } }>('/auth/refresh');
                const { accessToken, permissions } = res.data.data;
                const payload = JSON.parse(atob(accessToken.split('.')[1]));

                getAuthStore().getState().setAuth(
                    { id: payload.sub, role: payload.role, permissions },
                    accessToken,
                );

                processQueue(null, accessToken);
                originalRequest.headers.Authorization = `Bearer ${accessToken}`;
                return apiClient(originalRequest);
            } catch (refreshError) {
                processQueue(refreshError, null);
                getAuthStore().getState().logout();
                window.location.href = ROUTES.AUTH.LOGIN;
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    },
);
