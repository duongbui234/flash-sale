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

    logout: () =>
        set({ user: null, accessToken: null, isAuthenticated: false }),

    can: (permission: AppPermission) => {
        const user = get().user;
        if (!user) return false;
        return user.permissions.includes(permission);
    },
}));
