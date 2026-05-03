import type { ShippingProvider } from './order.types';

export const PROVIDER_LABEL: Record<ShippingProvider, string> = {
    GHN: 'Giao Hàng Nhanh',
    GHTK: 'Giao Hàng Tiết Kiệm',
    VIETTEL_POST: 'Viettel Post',
    JT_EXPRESS: 'J&T Express',
};

/** Build URL theo dõi đơn của carrier. Pattern xác minh manual lúc test E2E — nếu carrier đổi format,
 *  cập nhật ở đây (single source of truth). */
export function buildTrackingUrl(provider: ShippingProvider, trackingNumber: string): string {
    const enc = encodeURIComponent(trackingNumber);
    switch (provider) {
        case 'GHN':
            return `https://donhang.ghn.vn/?order_code=${enc}`;
        case 'GHTK':
            return `https://i.ghtk.vn/${enc}`;
        case 'VIETTEL_POST':
            return `https://viettelpost.com.vn/tra-cuu-don-hang/?orderNumber=${enc}`;
        case 'JT_EXPRESS':
            return `https://jtexpress.vn/vi/tracking/?billcode=${enc}`;
        default:
            // Phòng trường hợp BE thêm carrier mới trước khi FE được deploy.
            return '#tracking-unavailable';
    }
}
