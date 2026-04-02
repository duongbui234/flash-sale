/**
 * Format giá tiền theo chuẩn Shopee: ₫250.000
 */
export function formatPrice(price: number): string {
    return `₫${price.toLocaleString('vi-VN')}`;
}

/**
 * Lấy khoảng giá từ danh sách SKUs
 * - Cùng giá: "₫250.000"
 * - Khác giá: "₫250.000 - ₫350.000"
 */
export function getPriceRange(skus: { price: number }[]): string {
    if (skus.length === 0) return '₫0';
    const prices = skus.map((s) => s.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return min === max ? formatPrice(min) : `${formatPrice(min)} - ${formatPrice(max)}`;
}

/**
 * Tính phần trăm giảm giá
 */
export function getDiscountPercent(originalPrice: number, price: number): number {
    if (originalPrice <= 0 || price >= originalPrice) return 0;
    return Math.round(((originalPrice - price) / originalPrice) * 100);
}
