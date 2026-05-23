import { useInfiniteQuery } from '@tanstack/react-query';
import { voucherService } from '../services/voucher.service';
import type { CouponKind, PaginatedResult, Voucher } from '../types/voucher.types';

export const voucherKeys = {
    all: ['voucher'] as const,
    list: (params: { kind?: CouponKind; shopId?: string }) => ['voucher', 'list', params] as const,
    my: (params: { status?: 'usable' | 'used' | 'expired' }) => ['voucher', 'my', params] as const,
    byCode: (code: string) => ['voucher', 'byCode', code] as const,
    forShop: (shopId: string) => ['voucher', 'shop', shopId] as const,
    seller: () => ['voucher', 'dashboard', 'seller'] as const,
    admin: (params: { kind?: CouponKind; shopId?: string; isActive?: boolean; campaignId?: string }) =>
        ['voucher', 'dashboard', 'admin', params] as const,
};

interface Args {
    kind?: CouponKind;
    shopId?: string;
    limit?: number;
}

/** Infinite query cho danh sách voucher public (không cần auth). Cursor-based pagination. */
export function useVouchersQuery({ kind, shopId, limit = 20 }: Args = {}) {
    return useInfiniteQuery<PaginatedResult<Voucher>>({
        queryKey: voucherKeys.list({ kind, shopId }),
        queryFn: ({ pageParam }) =>
            voucherService.list({ kind, shopId, limit, cursor: pageParam as string | undefined }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 60_000,
    });
}
