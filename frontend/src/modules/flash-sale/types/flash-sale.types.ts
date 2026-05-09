// ============================================================================
// Flash Sale FE types — đồng bộ với Prisma schema (string Decimal cho Money).
// ============================================================================

export type FlashSaleCampaignStatus =
    | 'DRAFT'
    | 'SCHEDULED'
    | 'PRE_WARMING'
    | 'ACTIVE'
    | 'ENDED'
    | 'CANCELLED';

export interface FlashSaleItem {
    id: string;
    campaignId: string;
    skuId: string;
    flashSalePrice: string; // Decimal string
    allocatedStock: number;
    soldCount: number;
    /** Đọc từ Redis nếu campaign ACTIVE — undefined nếu detail-by-DB. */
    remainingStock?: number;
}

export interface FlashSaleCampaign {
    id: string;
    name: string;
    slug: string;
    startTime: string;
    endTime: string;
    status: FlashSaleCampaignStatus;
    maxUserPerSku: number;
    queueBatchSize: number;
    queueIntervalMs: number;
    createdBy: string | null;
    createdAt: string;
    updatedAt: string;
    items: FlashSaleItem[];
    /** 'redis' khi ACTIVE (real-time stock) hoặc 'db'. */
    stockSource?: 'redis' | 'db';
}

export interface JoinQueueResponse {
    position: number;
    estimatedWaitSeconds: number;
}

export type QueuePositionResponse =
    | { status: 'IN_QUEUE'; position: number; estimatedWaitSeconds: number }
    | { status: 'CHECKOUT_READY' }
    | { status: 'NOT_IN_QUEUE' };

export interface FlashSaleOrderItem {
    id: string;
    skuId: string;
    skuInfo: Record<string, unknown> | null;
    price: string;
    quantity: number;
}

/** Result của GET /products/skus/search — dùng cho admin SKU picker autocomplete. */
export interface SkuSearchResult {
    id: string;
    sku: string;
    price: string;
    originalPrice: string;
    attributes: Record<string, string>;
    product: { id: string; name: string };
}

export interface FlashSaleOrder {
    id: string;
    orderNumber: string;
    userId: string | null;
    shopId: string;
    shopName: string;
    subTotal: string;
    totalPrice: string;
    currencyCode: string;
    status: string;
    createdAt: string;
    items: FlashSaleOrderItem[];
}
