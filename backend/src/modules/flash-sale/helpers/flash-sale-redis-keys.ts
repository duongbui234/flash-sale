// ============================================================================
// Redis key builders — single source of truth cho key schema.
//
// Mọi service đụng Redis trong Flash Sale module PHẢI import từ đây — KHÔNG
// hardcode template literal trong service. Lý do:
//   - Đổi prefix 1 chỗ → đổi cả module
//   - Cleanup (SCAN) dùng cùng pattern
//   - Test mock dễ
//
// Schema:
//   flash:stock:{cId}:{skuId}                  INTEGER (remaining stock)
//   flash:campaign:{cId}                       JSON (metadata snapshot)
//   flash:queue:{cId}                          ZSET (member=userId, score=timestamp)
//   flash:checkout:{cId}:{userId}              "1" (TTL 300s)
//   flash:user_limit:{cId}:{userId}:{skuId}    INTEGER (purchased count)
// ============================================================================

const PREFIX = 'flash';

export const FlashSaleRedisKeys = {
    /** Tồn kho còn lại của 1 SKU trong 1 campaign — atomic DECRBY trong Lua. */
    stock: (campaignId: string, skuId: string) => `${PREFIX}:stock:${campaignId}:${skuId}`,

    /** Metadata campaign — JSON chứa startTime, endTime, status, batch config. */
    campaign: (campaignId: string) => `${PREFIX}:campaign:${campaignId}`,

    /** Virtual queue — ZSET, member=userId, score=join timestamp. */
    queue: (campaignId: string) => `${PREFIX}:queue:${campaignId}`,

    /** Checkout token — exists = user được phép mua. SETEX 300s. */
    checkout: (campaignId: string, userId: string) => `${PREFIX}:checkout:${campaignId}:${userId}`,

    /** Số lượng user đã mua cho 1 SKU — Lua INCRBY check max. */
    userLimit: (campaignId: string, userId: string, skuId: string) =>
        `${PREFIX}:user_limit:${campaignId}:${userId}:${skuId}`,

    /** Pattern SCAN cleanup — match mọi key thuộc 1 campaign. */
    cleanupPattern: (campaignId: string) => `${PREFIX}:*:${campaignId}*`,
} as const;
