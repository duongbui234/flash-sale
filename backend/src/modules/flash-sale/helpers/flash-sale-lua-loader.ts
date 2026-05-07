import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RedisService } from '@core/cache/redis.service';
import * as fs from 'fs';
import * as path from 'path';

// ============================================================================
// FlashSaleLuaLoader — load 2 Lua script vào Redis SCRIPT cache 1 lần khi boot,
// expose hàm execute*() dùng EVALSHA cho mọi call sau đó.
//
// Tại sao EVALSHA thay vì EVAL?
//   - EVAL gửi toàn bộ script text qua wire mỗi lần (~500 byte × N call)
//   - EVALSHA chỉ gửi SHA1 hash 40 char
//   - Với 100k call/s, tiết kiệm bandwidth + latency rõ rệt
//
// NOSCRIPT handling: nếu Redis bị restart/SCRIPT FLUSH, EVALSHA sẽ trả NOSCRIPT
// → catch lỗi → SCRIPT LOAD lại → retry. Đây là pattern chuẩn production.
// ============================================================================

/** Code trả về từ flash_purchase.lua. */
export enum FlashPurchaseResult {
    SUCCESS = 1,
    OUT_OF_STOCK = -1,
    USER_LIMIT_EXCEEDED = -2,
    CAMPAIGN_NOT_ACTIVE = -3,
}

@Injectable()
export class FlashSaleLuaLoader implements OnModuleInit {
    private readonly logger = new Logger(FlashSaleLuaLoader.name);
    private flashPurchaseSha = '';
    private flashCompensateSha = '';

    constructor(private readonly redisService: RedisService) {}

    async onModuleInit(): Promise<void> {
        await this.loadFlashPurchaseScript();
        await this.loadFlashCompensateScript();
    }

    /**
     * Load `flash_purchase.lua` vào Redis SCRIPT cache.
     * Gọi lại trong NOSCRIPT recovery (Redis bị restart hoặc SCRIPT FLUSH).
     */
    private async loadFlashPurchaseScript(): Promise<void> {
        const scriptPath = path.resolve(__dirname, '..', 'lua', 'flash_purchase.lua');
        const scriptContent = fs.readFileSync(scriptPath, 'utf-8');
        const redis = this.redisService.getClient();
        const sha = (await redis.script('LOAD', scriptContent)) as string;
        this.flashPurchaseSha = sha;
        this.logger.log(`Loaded flash_purchase.lua (SHA: ${sha})`);
    }

    /** Load `flash_compensate.lua` — atomic rollback khi DB tx fail. */
    private async loadFlashCompensateScript(): Promise<void> {
        const scriptPath = path.resolve(__dirname, '..', 'lua', 'flash_compensate.lua');
        const scriptContent = fs.readFileSync(scriptPath, 'utf-8');
        const redis = this.redisService.getClient();
        const sha = (await redis.script('LOAD', scriptContent)) as string;
        this.flashCompensateSha = sha;
        this.logger.log(`Loaded flash_compensate.lua (SHA: ${sha})`);
    }

    /**
     * Chạy `flash_purchase.lua` atomic — trái tim của Phase 9.
     *
     * Script làm 4 việc trong 1 atomic block (Redis single-thread → no race):
     *   0. GET meta, check status === 'ACTIVE'. Fail → return -3 (không chạm stock).
     *   1. GET user_limit, check `current + qty <= maxUserPerSku`. Fail → return -2.
     *   2. DECRBY stock theo qty. Nếu kết quả < 0 → INCRBY rollback, return -1.
     *   3. INCRBY user_limit theo qty. Return 1.
     *
     * NOSCRIPT auto-recover: nếu Redis restart/flush script cache → catch error,
     * gọi `SCRIPT LOAD` lại + retry. Caller không thấy disruption.
     *
     * @returns 1 = SUCCESS, -1 = OUT_OF_STOCK, -2 = USER_LIMIT_EXCEEDED,
     *          -3 = CAMPAIGN_NOT_ACTIVE. **Không throw** — caller (OrderService)
     *          tự map sang exception phù hợp
     */
    async executeFlashPurchase(params: {
        stockKey: string;
        userLimitKey: string;
        metaKey: string;
        quantity: number;
        maxUserPerSku: number;
    }): Promise<FlashPurchaseResult> {
        const { stockKey, userLimitKey, metaKey, quantity, maxUserPerSku } = params;
        const redis = this.redisService.getClient();

        try {
            const result = (await redis.evalsha(
                this.flashPurchaseSha,
                3, // numKeys
                stockKey,
                userLimitKey,
                metaKey,
                String(quantity),
                String(maxUserPerSku),
            )) as number;

            return result as FlashPurchaseResult;
        } catch (err) {
            const message = (err as Error).message ?? '';
            if (message.includes('NOSCRIPT')) {
                this.logger.warn('flash_purchase.lua evicted from Redis cache — reloading and retrying');
                await this.loadFlashPurchaseScript();
                return this.executeFlashPurchase(params);
            }
            throw err;
        }
    }

    /**
     * Chạy `flash_compensate.lua` atomic — rollback (stock + user_limit) khi DB tx fail
     * sau lúc flash_purchase đã thành công.
     *
     * Atomicity quan trọng vì nếu 1 trong 2 lệnh fail (network blip):
     *   - Stock hoàn nhưng user_limit còn cao → user bị USER_LIMIT_EXCEEDED vĩnh viễn
     *   - Stock chưa hoàn → bán thiếu, đối soát phải fix sau
     *
     * @returns 1 = OK
     */
    async executeFlashCompensate(params: {
        stockKey: string;
        userLimitKey: string;
        quantity: number;
    }): Promise<number> {
        const { stockKey, userLimitKey, quantity } = params;
        const redis = this.redisService.getClient();

        try {
            const result = (await redis.evalsha(
                this.flashCompensateSha,
                2,
                stockKey,
                userLimitKey,
                String(quantity),
            )) as number;
            return result;
        } catch (err) {
            const message = (err as Error).message ?? '';
            if (message.includes('NOSCRIPT')) {
                this.logger.warn('flash_compensate.lua evicted from Redis cache — reloading and retrying');
                await this.loadFlashCompensateScript();
                return this.executeFlashCompensate(params);
            }
            throw err;
        }
    }
}
