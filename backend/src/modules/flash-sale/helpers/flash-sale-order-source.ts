// ============================================================================
// Nhận diện OrderItem thuộc Flash Sale qua snapshot `skuInfo`.
//
// FlashSaleOrderService ghi `skuInfo = { source: 'flash-sale', campaignId, ... }`
// lúc tạo đơn. Các luồng chung (hủy, hoàn tất) dùng helper này để rẽ đơn
// flash sale sang kệ kho flash sale thay vì kệ thường.
// ============================================================================

export const FLASH_SALE_ORDER_SOURCE = 'flash-sale';

/**
 * Trả campaignId nếu item là đơn flash sale, ngược lại `null`.
 *
 * @param skuInfo - JSON snapshot của OrderItem (có thể null với đơn cũ)
 */
export function flashSaleCampaignIdOf(skuInfo: unknown): string | null {
    if (!skuInfo || typeof skuInfo !== 'object' || Array.isArray(skuInfo)) return null;
    const info = skuInfo as Record<string, unknown>;
    if (info['source'] !== FLASH_SALE_ORDER_SOURCE) return null;
    return typeof info['campaignId'] === 'string' ? info['campaignId'] : null;
}
