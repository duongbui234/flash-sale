import { create } from 'zustand';
import type { AuthState } from '../types/auth.types';
import type { AppPermission } from '@flash-sale/shared-types';

export const useAuthStore = create<AuthState>((set, get) => ({
    user: null,
    accessToken: null,
    isAuthenticated: false,
    isInitializing: true, // Starts true — blocks ProtectedRoute redirect until refresh completes

    setAuth: (user, accessToken) =>
        set({ user, accessToken, isAuthenticated: true, isInitializing: false }),

    setAccessToken: (accessToken) =>
        set({ accessToken }),

    setInitialized: () =>
        set({ isInitializing: false }),

    clearAuth: () =>
        set({ user: null, accessToken: null, isAuthenticated: false }),

    logout: async () => {
        try {
            // Tải authService khi người dùng thực sự logout để tránh vòng import lúc khởi tạo store.
            const { authService } = await import('../services/auth.service');
            await authService.logout();
        } catch (err) {
            console.error('Failed to call backend logout API:', err);
        } finally {
            get().clearAuth();
        }
    },

    can: (permission: AppPermission) => {
        const user = get().user;
        if (!user) return false;
        return user.permissions.includes(permission);
    },
}));
