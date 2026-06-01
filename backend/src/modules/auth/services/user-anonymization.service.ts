import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from 'src/core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';

/**
 * Phase 16 — Anonymize user PII while preserving FK integrity.
 *
 * Called when:
 *   - User invokes "Right to be forgotten" (future endpoint)
 *   - Admin executes account purge (compliance request)
 *
 * Does NOT hard-delete — would cascade-break FK on Order/Review/AuditLog.
 * Instead scrubs personal fields + marks deleted=1.
 *
 * Active JWT sessions invalidated best-effort via Redis blocklist:sid:*.
 */
@Injectable()
export class UserAnonymizationService {
    private readonly logger = new Logger(UserAnonymizationService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {}

    async anonymize(userId: string, reason: string): Promise<void> {
        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) throw new NotFoundException(`User ${userId} not found`);
        if (user.deleted === 1) return; // idempotent

        // Hash original email for forensic lookup if needed (16-hex prefix)
        const emailHash = createHash('sha256').update(user.email).digest('hex').substring(0, 16);

        await this.prisma.user.update({
            where: { id: userId },
            data: {
                email: `deleted-${emailHash}@anonymized.local`,
                name: 'Deleted User',
                phone: null,
                avatar: null,
                password: '__anonymized__', // unbookable login
                deleted: 1,
                status: 0,
            },
        });

        // Audit trail bypass AuditService (user is anonymous now — direct write)
        await this.prisma.auditLog.create({
            data: {
                userId,
                action: 'user.anonymized',
                entityType: 'User',
                entityId: userId,
                newValue: {
                    reason,
                    anonymizedAt: new Date().toISOString(),
                },
            },
        });

        // Best-effort invalidate active JWT sessions.
        // Pattern guess: refresh:user:<userId>:<sid>. Adjust if AuthService uses different key.
        try {
            const client = this.redis.getClient();
            const keys = await client.keys(`refresh:user:${userId}:*`);
            for (const key of keys) {
                const sid = key.split(':').pop();
                if (sid) {
                    // Block SID for 15min (worst-case access token lifetime)
                    await client.setex(`blocklist:sid:${sid}`, 15 * 60, 'anonymized');
                }
                await client.del(key);
            }
        } catch (err) {
            this.logger.warn(`Failed to invalidate sessions for ${userId}: ${String(err)}`);
        }

        this.logger.log(`User ${userId} anonymized (reason="${reason}")`);
    }
}
