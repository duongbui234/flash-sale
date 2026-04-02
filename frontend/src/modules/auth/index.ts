// 🔑 Auth Module — Public API
// Ngoài module chỉ import từ đây: import { useAuthStore, AuthProvider } from '@/modules/auth'
export { AuthProvider } from './components/AuthProvider';
export { ProtectedRoute } from './components/ProtectedRoute';
export { Authorized } from './components/Authorized';
export { useAuthStore } from './stores/auth.store';
export { authService } from './services/auth.service';
// Re-export from shared-types for convenience
export { PERMISSIONS } from '@flash-sale/shared-types';
export type { AppPermission } from '@flash-sale/shared-types';
export type { User, AuthState, LoginRequest, RegisterRequest, AuthResponse } from './types/auth.types';
