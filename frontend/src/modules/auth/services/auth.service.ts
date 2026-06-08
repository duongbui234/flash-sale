import { apiClient } from '@/shared/lib/api';
import type { LoginRequest, RegisterRequest, AuthResponse } from '../types/auth.types';

export const authService = {
    login: (data: LoginRequest) =>
        apiClient.post<AuthResponse>('/auth/login', data),

    register: (data: RegisterRequest) =>
        apiClient.post<AuthResponse>('/auth/register', data),

    refresh: () =>
        apiClient.post<AuthResponse>('/auth/refresh'),
    
    logout: () =>
        apiClient.post('/auth/logout'),
};
