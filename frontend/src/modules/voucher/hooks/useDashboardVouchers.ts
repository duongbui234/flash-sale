import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
    voucherService,
    type CreateAdminVoucherPayload,
    type CreateSellerVoucherPayload,
    type UpdateVoucherPayload,
} from '../services/voucher.service';
import type { CouponKind, PaginatedResult, Voucher } from '../types/voucher.types';
import { voucherKeys } from './useVouchersQuery';

// ============================================================================
// React Query hooks cho dashboard CRUD (seller `/dashboard/vouchers` + admin `/admin/vouchers`).
// Tách riêng khỏi public list để tránh nhầm cache key — public + dashboard có context khác nhau.
// ============================================================================

const LIMIT = 20;

/** Infinite list voucher của shop hiện tại (seller). BE auto resolve shop từ userId. */
export function useSellerVouchersQuery() {
    return useInfiniteQuery<PaginatedResult<Voucher>>({
        queryKey: voucherKeys.seller(),
        queryFn: ({ pageParam }) =>
            voucherService.listForSeller({ limit: LIMIT, cursor: pageParam as string | undefined }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
    });
}

interface AdminFilters {
    kind?: CouponKind;
    shopId?: string;
    isActive?: boolean;
    campaignId?: string;
}

/** Infinite list voucher toàn hệ thống cho admin (lọc theo kind/shop/isActive). */
export function useAdminVouchersQuery(filters: AdminFilters = {}) {
    return useInfiniteQuery<PaginatedResult<Voucher>>({
        queryKey: voucherKeys.admin(filters),
        queryFn: ({ pageParam }) =>
            voucherService.listForAdmin({
                ...filters,
                limit: LIMIT,
                cursor: pageParam as string | undefined,
            }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (last) => last.nextCursor ?? undefined,
    });
}

export function useCreateSellerVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (payload: CreateSellerVoucherPayload) => voucherService.createSeller(payload),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.seller() });
            // Public list cũng đổi (voucher mới có thể public) → invalidate luôn cho an toàn.
            qc.invalidateQueries({ queryKey: voucherKeys.all });
        },
    });
}

export function useCreateAdminVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (payload: CreateAdminVoucherPayload) => voucherService.createAdmin(payload),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.all });
        },
    });
}

export function useUpdateSellerVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, payload }: { id: string; payload: UpdateVoucherPayload }) =>
            voucherService.updateSeller(id, payload),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.seller() });
            qc.invalidateQueries({ queryKey: voucherKeys.all });
        },
    });
}

export function useUpdateAdminVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, payload }: { id: string; payload: UpdateVoucherPayload }) =>
            voucherService.updateAdmin(id, payload),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.all });
        },
    });
}

export function useDeleteSellerVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => voucherService.deleteSeller(id),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.seller() });
            qc.invalidateQueries({ queryKey: voucherKeys.all });
        },
    });
}

export function useDeleteAdminVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => voucherService.deleteAdmin(id),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: voucherKeys.all });
        },
    });
}
