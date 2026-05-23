import { useInfiniteQuery } from '@tanstack/react-query';
import { voucherService } from '../services/voucher.service';
import { voucherKeys } from './useVouchersQuery';
import type { PaginatedResult, WalletEntry, WalletStatus } from '../types/voucher.types';

/** Infinite query cho ví voucher của user hiện tại — filter theo status (usable/used/expired). */
export function useMyVouchersQuery(status?: WalletStatus, limit = 20) {
    return useInfiniteQuery<PaginatedResult<WalletEntry>>({
        queryKey: voucherKeys.my({ status }),
        queryFn: ({ pageParam }) =>
            voucherService.listMy({ status, limit, cursor: pageParam as string | undefined }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
        staleTime: 30_000,
    });
}
