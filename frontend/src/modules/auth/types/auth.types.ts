import type { AppPermission } from '@flash-sale/shared-types';

export interface User {
    id: string;
    role: string;
    permissions: AppPermission[];
}

export interface AuthState {
    user: User | null;
    accessToken: string | null;
    isAuthenticated: boolean;
    isInitializing: boolean; // true until first refresh attempt completes
    setAuth: (user: User, accessToken: string) => void;
    setAccessToken: (token: string) => void;
    setInitialized: () => void;
    clearAuth: () => void;
    logout: () => void;
    can: (permission: AppPermission) => boolean;
}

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
    permissions: AppPermission[];
}
