import { useAuthStore } from '@/features/auth/hooks/useAuthStore';
import { AuthResponse } from '@/features/auth/auth.service';
import axios from "axios";

export const apiClient = axios.create({
    baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000/api/v1",
    // Quan trọng: tính năng cho phép đính kèm Cookie
    // trong những giao dịch xuyên biên giới (CORS) giữa Cổng 5173 và 3000
    withCredentials: true,
    headers: {
        "Content-Type": "application/json",
    },
});

// Instance "trần" — KHÔNG có interceptor, chỉ dùng cho refresh token
const rawAxios = axios.create({
    baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1",
    withCredentials: true,
});


// Bộ đánh chặn trước khi máy bay cất cánh (Request Interceptor)
apiClient.interceptors.request.use(
    (config) => {
        const token = useAuthStore.getState().accessToken;
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

let isRefreshing = false;
let failedQueue: Array<{ resolve: Function, reject: Function }> = [];
const processQueue = (error: any, token: string | null) => {
    failedQueue.forEach((promise) => {
        error ? promise.reject(error) : promise.resolve(token);
    })
    failedQueue = [];
}

// Bộ đánh chặn lúc MÁY BAY hạ cánh mang theo kết quả (Response Interceptor)
apiClient.interceptors.response.use(
    (response) => {
        // Nếu NestJS báo thành công 200 => Trả thẳng cục data ra ngoài, bớt một tầng `.data` lồng nhau.
        return response.data;
    },
    async (error) => {        
        const originalRequest = error.config;
        // Nếu 401 VÀ chưa retry
        if (error.response?.status === 401 && !originalRequest._retry) {
            // Nếu đang refresh → Xếp hàng chờ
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
                // Gọi API refresh (refreshToken tự gửi qua httpOnly cookie)
                const res = await rawAxios.post<{ data: AuthResponse }>('/auth/refresh');
                const accessToken = res.data.data.accessToken;
                const payload = JSON.parse(atob(accessToken.split('.')[1]));
                useAuthStore.getState().setAuth({ id: payload.sub, role: payload.role }, accessToken);

                processQueue(null, accessToken);
                originalRequest.headers.Authorization = `Bearer ${accessToken}`;
                return apiClient(originalRequest);
            } catch (refreshError) {                
                processQueue(refreshError, null);
                useAuthStore.getState().logout();
                window.location.href = '/login';
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }
        return Promise.reject(error);
    }





);