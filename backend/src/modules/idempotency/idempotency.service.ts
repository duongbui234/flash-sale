import { ConflictException, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from 'src/core/database/prisma.service';
import type { Prisma } from 'src/generated/prisma/client';

// ============================================================================
// IdempotencyService — Stripe spec lifecycle cho HTTP idempotency.
//
// Workflow:
//   1. claim(key, userId, endpoint, requestHash) — atomic INSERT ON CONFLICT
//      - INSERT thành công → first time, status=IN_PROGRESS, lockedAt=NOW
//      - Conflict + status=COMPLETED + same hash → return cached response
//      - Conflict + status=COMPLETED + diff hash → throw 422 idempotency_key_reuse
//      - Conflict + status=IN_PROGRESS + lockedAt < 30s ago → throw 409 in_flight
//      - Conflict + status=IN_PROGRESS + lockedAt > 30s ago → stale takeover (UPDATE lockedAt)
//   2. complete(...) — sau controller success: UPDATE status=COMPLETED + cache response
//   3. release(...) — sau controller error: DELETE row → cho phép retry tạo fresh
//
// TTL 24h, lock window 30s. cleanup cron handle expired rows.
// ============================================================================

const LOCK_WINDOW_MS = 30_000; // 30s soft lock — Stripe khuyến nghị 30-60s
const TTL_MS = 24 * 60 * 60 * 1000; // 24h retention

export interface ClaimResult {
    /** True nếu đây là lần đầu (handler nên chạy). False nếu cached (bypass handler). */
    firstTime: boolean;
    /** Cached response để replay nếu firstTime=false. */
    cached?: {
        statusCode: number;
        responseBody: unknown;
    };
}

@Injectable()
export class IdempotencyService {
    private readonly logger = new Logger(IdempotencyService.name);

    constructor(private readonly prisma: PrismaService) {}

    /**
     * Claim idempotency key — atomic INSERT ON CONFLICT logic.
     * Throw 409 nếu in-flight, 422 nếu hash mismatch, OK nếu first time hoặc stale takeover.
     */
    async claim(
        key: string,
        userId: string,
        endpoint: string,
        requestHash: Buffer,
        method: string = 'POST',
    ): Promise<ClaimResult> {
        return await this.prisma.$transaction(async (tx) => {
            const now = new Date();
            const expiresAt = new Date(now.getTime() + TTL_MS);

            // Try INSERT first — atomic claim cho first-time request.
            // ON CONFLICT DO NOTHING + RETURNING giúp detect first vs duplicate.
            const inserted = await tx.$queryRaw<Array<{ key: string }>>`
                INSERT INTO platform.idempotency_keys (
                    user_id, endpoint, method, key, request_hash,
                    status, locked_at, expires_at, created_at
                )
                VALUES (
                    ${userId}::uuid, ${endpoint}, ${method}, ${key}, ${requestHash},
                    'IN_PROGRESS', ${now}, ${expiresAt}, ${now}
                )
                ON CONFLICT DO NOTHING
                RETURNING key
            `;

            if (inserted.length > 0) {
                // First time — handler chạy, interceptor sẽ gọi complete() sau.
                return { firstTime: true };
            }

            // Conflict — read existing row trong cùng tx (consistent snapshot).
            const existing = await tx.idempotencyKey.findUnique({
                where: { userId_endpoint_key: { userId, endpoint, key } },
            });

            if (!existing) {
                // Race condition cực hiếm: row vừa bị cleanup giữa INSERT và SELECT.
                // Retry claim 1 lần — nếu vẫn fail, throw 500.
                throw new ConflictException({
                    code: 'IDEMPOTENCY_INCONSISTENT',
                    message: 'Idempotency key state inconsistent — please retry',
                });
            }

            // Compare requestHash — bytea Buffer compare, equal nếu byte-for-byte match.
            const hashMatch = Buffer.compare(Buffer.from(existing.requestHash), requestHash) === 0;
            if (!hashMatch) {
                throw new UnprocessableEntityException({
                    code: 'IDEMPOTENCY_KEY_REUSE',
                    message: 'Idempotency-Key đã được dùng với request body khác',
                });
            }

            if (existing.status === 'COMPLETED') {
                // Cached response — replay byte-for-byte.
                return {
                    firstTime: false,
                    cached: {
                        statusCode: existing.statusCode ?? 200,
                        responseBody: existing.responseBody,
                    },
                };
            }

            // status = IN_PROGRESS
            const lockAge = now.getTime() - (existing.lockedAt?.getTime() ?? 0);
            if (lockAge < LOCK_WINDOW_MS) {
                // Concurrent in-flight request → reject 409.
                throw new ConflictException({
                    code: 'IDEMPOTENCY_IN_FLIGHT',
                    message: 'Request đang được xử lý — vui lòng đợi và retry sau',
                });
            }

            // Stale lock (>30s) — server có thể crash giữa chừng. Takeover.
            await tx.idempotencyKey.update({
                where: { userId_endpoint_key: { userId, endpoint, key } },
                data: { lockedAt: now },
            });
            this.logger.warn(`Stale lock takeover: key=${key} endpoint=${endpoint} lockAge=${lockAge}ms`);
            return { firstTime: true };
        });
    }

    /**
     * Mark COMPLETED + cache response sau khi controller xử lý xong.
     */
    async complete(
        key: string,
        userId: string,
        endpoint: string,
        statusCode: number,
        responseBody: unknown,
    ): Promise<void> {
        await this.prisma.idempotencyKey.update({
            where: { userId_endpoint_key: { userId, endpoint, key } },
            data: {
                status: 'COMPLETED',
                statusCode,
                responseBody: responseBody as Prisma.InputJsonValue,
                completedAt: new Date(),
                lockedAt: null,
            },
        });
    }

    /**
     * Release lock (DELETE row) khi controller throw error.
     * Mục đích: cho phép retry với cùng key tạo row mới (fresh attempt).
     * Stripe behavior: error responses NOT cached (chỉ success cached).
     */
    async release(key: string, userId: string, endpoint: string): Promise<void> {
        await this.prisma.idempotencyKey
            .delete({
                where: { userId_endpoint_key: { userId, endpoint, key } },
            })
            .catch(() => {
                // Already deleted hoặc không tồn tại — ignore.
            });
    }
}
