import { Injectable, Logger } from '@nestjs/common';
import type { Namespace, Server } from 'socket.io';

// ============================================================================
// RealtimeSessionRegistry — ngắt mọi socket của một phiên đăng nhập khi phiên bị thu hồi.
//
// Mỗi gateway đăng ký namespace của mình lúc init và cho socket vào room `session:{sid}`.
// `disconnectSockets()` đi qua Redis adapter nên ngắt được socket ở mọi pod,
// không chỉ pod đang xử lý request logout.
// ============================================================================

export const sessionRoom = (sid: string) => `session:${sid}`;

@Injectable()
export class RealtimeSessionRegistry {
    private readonly logger = new Logger(RealtimeSessionRegistry.name);
    private readonly namespaces = new Set<Server | Namespace>();

    register(namespace: Server | Namespace): void {
        this.namespaces.add(namespace);
    }

    /**
     * Ngắt socket của phiên trên mọi namespace đã đăng ký. Không throw: logout
     * không được hỏng chỉ vì Redis adapter tạm lỗi (socket vẫn tự hết hạn ở `exp`).
     */
    disconnectSession(sid: string): void {
        for (const namespace of this.namespaces) {
            try {
                namespace.in(sessionRoom(sid)).disconnectSockets(true);
            } catch (err) {
                this.logger.warn(`disconnect session ${sid} failed: ${(err as Error).message}`);
            }
        }
    }
}
