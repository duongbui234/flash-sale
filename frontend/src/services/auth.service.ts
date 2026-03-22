import { apiClient } from '@/lib/axios';

export interface LoginRequest {
    email: string;
    password: string;
}

export interface RegisterRequest {
    email: string;
    password: string;
    name: string;
}

export interface AuthResponse {
    accessToken: string;
    refreshToken: string;
}

export const authService = {
    login: (data: LoginRequest) =>
        apiClient.post<AuthResponse>('/auth/login', data),

    register: (data: RegisterRequest) =>
        apiClient.post<AuthResponse>('/auth/register', data),

    refresh: (refreshToken: string) =>
        apiClient.post<AuthResponse>('/auth/refresh', { refreshToken }),
};
