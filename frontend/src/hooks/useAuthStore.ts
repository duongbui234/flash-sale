import { create } from 'zustand';

interface User {
    id: string;
    role: string;
}

interface AuthState {
    user: User | null;
    accessToken: string | null;
    isAuthenticated: boolean;

    // Actions
    setAuth: (user: User, accessToken: string) => void;
    setAccessToken: (token: string) => void;
    logout: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
    user: null,
    accessToken: null,
    isAuthenticated: false,

    setAuth: (user, accessToken) =>
        set({ user, accessToken, isAuthenticated: true }),

    setAccessToken: (accessToken) =>
        set({ accessToken }),

    logout: () =>
        set({ user: null, accessToken: null, isAuthenticated: false }),
}));
