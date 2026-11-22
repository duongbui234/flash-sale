import { Manager, type ManagerOptions, type Socket } from 'socket.io-client';
import { env } from '@/config/env';
import { useAuthStore } from '@/modules/auth/stores/auth.store';
import { refreshSession } from '@/shared/lib/api/interceptors';

// ============================================================================
// Một Manager duy nhất cho mọi namespace (/flash-sale, /notifications).
//
// `io(url, opts)` tự cache Manager theo origin và chỉ dùng option của LẦN GỌI ĐẦU:
// trước đây /notifications (component con, effect chạy trước) tạo Manager với
// option mặc định → `transports: ['websocket']` và cấu hình reconnect của
// /flash-sale bị lờ đi. Gom về đây để cấu hình kết nối chỉ có một nguồn.
// Hai namespace vẫn chung một kết nối WebSocket (multiplexing).
// ============================================================================

export const SOCKET_MANAGER_OPTIONS = {
    // Chỉ WebSocket: bỏ long polling → không cần sticky session sau load balancer
    transports: ['websocket'],
    withCredentials: true,
    // Socket chỉ nối khi provider gọi connect() (đã có token)
    autoConnect: false,
    reconnection: true,
    // Không đặt reconnectionAttempts → mặc định Infinity. Giới hạn 5 lần (~20 giây)
    // nghĩa là một lần deploy hay mạng chập chờn lúc giờ vàng làm tab im lặng vĩnh viễn.
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    randomizationFactor: 0.5,
} satisfies Partial<ManagerOptions>;

/**
 * `http://host:port/api/v1` → `http://host:port`.
 * Socket.IO nối tới origin, namespace là phần path.
 */
export function extractBaseUrl(apiUrl: string): string {
    try {
        return new URL(apiUrl).origin;
    } catch {
        return apiUrl;
    }
}

let manager: Manager | null = null;

export function getSocketManager(): Manager {
    manager ??= new Manager(extractBaseUrl(env.API_URL), SOCKET_MANAGER_OPTIONS);
    return manager;
}

/**
 * Socket của một namespace trên Manager chung.
 *
 * `manager.socket(nsp)` trả lại socket đã cache và BỎ QUA option mới, nên `auth`
 * là callback: mỗi lần (nối lại) đều đọc access token mới nhất trong store.
 */
export function namespaceSocket<S extends Socket = Socket>(nsp: string): S {
    return getSocketManager().socket(nsp, {
        auth: (cb) => cb({ token: useAuthStore.getState().accessToken }),
    }) as S;
}

/**
 * Server chủ động ngắt (`io server disconnect`) khi token hết hạn hoặc phiên bị thu hồi;
 * client Socket.IO KHÔNG tự nối lại trong trường hợp này. Làm mới token rồi nối lại;
 * refresh thất bại nghĩa là phiên đã bị thu hồi → đăng xuất.
 *
 * @returns hàm gỡ listener
 */
export function reconnectOnServerKick(socket: Socket): () => void {
    let lastKickAt = 0;
    const onDisconnect = async (reason: Socket.DisconnectReason) => {
        if (reason !== 'io server disconnect') return;
        if (!useAuthStore.getState().isAuthenticated) return;

        // Bị ngắt lại ngay sau khi vừa làm mới → token mới cũng bị từ chối, dừng để không lặp vô hạn
        const now = Date.now();
        if (now - lastKickAt < 10_000) return;
        lastKickAt = now;

        try {
            await refreshSession();
            socket.connect();
        } catch {
            useAuthStore.getState().clearAuth();
        }
    };
    socket.on('disconnect', onDisconnect);
    return () => {
        socket.off('disconnect', onDisconnect);
    };
}
