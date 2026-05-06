import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RedisService } from '@core/cache/redis.service';
import * as fs from 'fs';
import * as path from 'path';

// ============================================================================
// FlashSaleLuaLoader — load `flash_purchase.lua` vào Redis 1 lần khi boot,
// expose hàm executeFlashPurchase() dùng EVALSHA cho mọi call sau đó.
//
// Tại sao EVALSHA thay vì EVAL?
//   - EVAL gửi toàn bộ script text qua wire mỗi lần (~500 byte × N call)
//   - EVALSHA chỉ gửi SHA1 hash 40 char
//   - Với 100k call/s, tiết kiệm bandwidth + latency rõ rệt
//
// NOSCRIPT handling: nếu Redis bị restart/SCRIPT FLUSH, EVALSHA sẽ trả NOSCRIPT
// → catch lỗi → SCRIPT LOAD lại → retry. Đây là pattern chuẩn production.
// ============================================================================

/** Code trả về từ Lua script — đồng bộ với `flash_purchase.lua`. */
export enum FlashPurchaseResult {
    SUCCESS = 1,
    OUT_OF_STOCK = -1,
    USER_LIMIT_EXCEEDED = -2,
}

@Injectable()
export class FlashSaleLuaLoader implements OnModuleInit {
    private readonly logger = new Logger(FlashSaleLuaLoader.name);
    private flashPurchaseSha = '';

    constructor(private readonly redisService: RedisService) {}

    /**
     * NestJS lifecycle — chạy 1 lần khi module init.
     * Load `flash_purchase.lua` vào Redis SCRIPT cache, lưu SHA1 hash để dùng EVALSHA.
     */
    async onModuleInit(): Promise<void> {
        await this.loadFlashPurchaseScript();
    }

    /**
     * Đọc nội dung file `flash_purchase.lua` từ disk + gọi `SCRIPT LOAD` trên Redis.
     *
     * Redis trả về SHA1 hash 40 char — cache để các call sau dùng EVALSHA. Pattern này
     * được gọi lại trong NOSCRIPT recovery (Redis bị restart hoặc SCRIPT FLUSH).
     */
    private async loadFlashPurchaseScript(): Promise<void> {
        const scriptPath = path.resolve(__dirname, '..', 'lua', 'flash_purchase.lua');
        const scriptContent = fs.readFileSync(scriptPath, 'utf-8');

        const redis = this.redisService.getClient();
        // ioredis: redis.script('LOAD', content) → trả về SHA1 string.
        const sha = (await redis.script('LOAD', scriptContent)) as string;
        this.flashPurchaseSha = sha;

        this.logger.log(`Loaded flash_purchase.lua (SHA: ${sha})`);
    }

    /**
     * Chạy `flash_purchase.lua` atomic trên Redis qua EVALSHA — trái tim của Phase 9.
     *
     * Script làm 3 việc trong 1 atomic block (Redis single-thread → no race):
     *   1. GET user_limit, check `current + qty <= maxUserPerSku`. Fail → return -2.
     *   2. DECRBY stock theo qty. Nếu kết quả < 0 → INCRBY rollback, return -1.
     *   3. INCRBY user_limit theo qty. Return 1.
     *
     * NOSCRIPT auto-recover: nếu Redis restart/flush script cache → catch error, gọi
     * `SCRIPT LOAD` lại + retry. Caller không thấy disruption.
     *
     * @param params.stockKey - Redis key dạng `flash:stock:{cid}:{skuId}`
     * @param params.userLimitKey - `flash:user_limit:{cid}:{uid}:{skuId}`
     * @param params.quantity - Số lượng muốn mua (1..N)
     * @param params.maxUserPerSku - Giới hạn của campaign (vd 1)
     * @returns 1 = SUCCESS, -1 = OUT_OF_STOCK, -2 = USER_LIMIT_EXCEEDED. **Không throw** —
     *          caller (OrderService) tự map sang exception phù hợp
     */
    async executeFlashPurchase(params: {
        stockKey: string;
        userLimitKey: string;
        quantity: number;
        maxUserPerSku: number;
    }): Promise<FlashPurchaseResult> {
        const { stockKey, userLimitKey, quantity, maxUserPerSku } = params;
        const redis = this.redisService.getClient();

        try {
            const result = (await redis.evalsha(
                this.flashPurchaseSha,
                2, // numKeys
                stockKey,
                userLimitKey,
                String(quantity),
                String(maxUserPerSku),
            )) as number;

            return result as FlashPurchaseResult;
        } catch (err) {
            const message = (err as Error).message ?? '';
            if (message.includes('NOSCRIPT')) {
                this.logger.warn('Lua script evicted from Redis cache — reloading and retrying');
                await this.loadFlashPurchaseScript();
                return this.executeFlashPurchase(params);
            }
            throw err;
        }
    }
}
