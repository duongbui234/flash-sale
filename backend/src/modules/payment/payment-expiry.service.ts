import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'crypto';

import { RedisService } from 'src/core/cache/redis.service';
import { isWorkerOff } from 'src/common/workers-off';
import { PaymentService } from './payment.service';
import { PaymentConfig } from './payment.config';

@Injectable()
export class PaymentExpiryService {
    private readonly logger = new Logger(PaymentExpiryService.name);
    private readonly LOCK_KEY = 'cron:payment-expire';
    private readonly instanceId: string;

    constructor(
        private readonly redis: RedisService,
        private readonly paymentService: PaymentService,
        private readonly config: PaymentConfig,
    ) {
        this.instanceId = randomUUID();
    }

    @Cron(CronExpression.EVERY_MINUTE)
    async tick(): Promise<void> {
        if (isWorkerOff('payment-expiry')) return;
        const acquired = await this.acquireLock();
        if (!acquired) {
            this.logger.debug('Lock held by another instance, skip tick');
            return;
        }

        try {
            const startMs = Date.now();
            const count = await this.processBatch();
            if (count > 0) {
                this.logger.log(`Expired ${count} payments in ${Date.now() - startMs}ms`);
            }
        } catch (error) {
            this.logger.error('Expiry batch crashed', (error as Error).stack);
        } finally {
            await this.releaseLock();
        }
    }

    private async acquireLock(): Promise<boolean> {
        const result = await this.redis
            .getClient()
            .set(this.LOCK_KEY, this.instanceId, 'EX', this.config.expiryLockTtlSeconds, 'NX');
        return result === 'OK';
    }

    // Lua script — atomic check-and-delete
    private async releaseLock(): Promise<void> {
        const luaScript = `
            if redis.call("GET", KEYS[1]) == ARGV[1] then
                return redis.call("DEL", KEYS[1])
            else
                return 0
            end
        `;
        try {
            await this.redis.getClient().eval(luaScript, 1, this.LOCK_KEY, this.instanceId);
        } catch (error) {
            this.logger.warn(`Failed to release lock: ${(error as Error).message}`);
        }
    }

    private async processBatch(): Promise<number> {
        const stale = await this.paymentService.findStalePayments(this.config.expiryBatchSize);
        if (stale.length === 0) return 0;

        let successCount = 0;
        for (const payment of stale) {
            try {
                await this.paymentService.expireSinglePayment(payment.id, payment.version);
                successCount++;
            } catch (error) {
                this.logger.warn(`Skip payment ${payment.id}: ${(error as Error).message}`);
            }
        }
        return successCount;
    }
}
