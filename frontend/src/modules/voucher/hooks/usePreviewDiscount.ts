import { useQuery } from '@tanstack/react-query';
import { voucherService } from '../services/voucher.service';
import type { PreviewDiscountResult } from '../types/voucher.types';

/**
 * Preview discount cho cart hiện tại với danh sách voucher codes user chọn.
 * Sort codes trước khi đưa vào queryKey → cùng tập codes ở thứ tự khác nhau hit cùng cache entry.
 */
export function usePreviewDiscount(couponCodes: string[], enabled = true) {
    const sortedKey = [...couponCodes].sort().join(',');
    return useQuery<PreviewDiscountResult>({
        queryKey: ['voucher', 'preview-discount', sortedKey],
        queryFn: () => voucherService.previewDiscount(couponCodes),
        enabled: enabled && couponCodes.length > 0,
        staleTime: 30_000,
    });
}
