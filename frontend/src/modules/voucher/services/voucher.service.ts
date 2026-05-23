import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type {
    Voucher,
    WalletEntry,
    PaginatedResult,
    PreviewDiscountResult,
    CouponKind,
    DiscountType,
    WalletStatus,
} from '../types/voucher.types';

// apiClient interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
// TS vẫn nghĩ là AxiosResponse nên cần cast rồi lấy .data.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

interface ListParams {
    kind?: CouponKind;
    shopId?: string;
    cursor?: string;
    limit?: number;
}

interface ListMyParams {
    status?: WalletStatus;
    cursor?: string;
    limit?: number;
}

interface ListForShopParams {
    cursor?: string;
    limit?: number;
}

// Dashboard CRUD payloads — khớp với BE DTO (create-seller-voucher.dto.ts / create-admin-voucher.dto.ts).
// Decimal field gửi dạng string để tránh mất precision khi JSON serialize.
export interface CreateSellerVoucherPayload {
    campaignName?: string;
    code: string;
    type: DiscountType;
    discountValue: string;
    minOrderValue?: string;
    maxDiscount?: string;
    usageLimit: number;
    perUserLimit: number;
    startDate: string;
    endDate: string;
}

export interface CreateAdminVoucherPayload extends CreateSellerVoucherPayload {
    kind: CouponKind;
}

export interface UpdateVoucherPayload {
    endDate?: string;
    usageLimit?: number;
    isActive?: boolean;
}

export interface VoucherStats {
    claimed: number;
    used: number;
    totalDiscount: string;
}

interface ListDashboardParams {
    cursor?: string;
    limit?: number;
}

interface ListAdminParams extends ListDashboardParams {
    kind?: CouponKind;
    shopId?: string;
    isActive?: boolean;
    campaignId?: string;
}

export const voucherService = {
    list: (params: ListParams = {}): Promise<PaginatedResult<Voucher>> =>
        unwrap<PaginatedResult<Voucher>>(apiClient.get('/vouchers', { params })),

    listMy: (params: ListMyParams = {}): Promise<PaginatedResult<WalletEntry>> =>
        unwrap<PaginatedResult<WalletEntry>>(apiClient.get('/vouchers/my', { params })),

    getByCode: (code: string): Promise<Voucher> =>
        unwrap<Voucher>(apiClient.get(`/vouchers/${encodeURIComponent(code)}`)),

    claim: (code: string): Promise<WalletEntry> =>
        unwrap<WalletEntry>(apiClient.post('/vouchers/claim', { code })),

    listForShop: (shopId: string, params: ListForShopParams = {}): Promise<PaginatedResult<Voucher>> =>
        unwrap<PaginatedResult<Voucher>>(apiClient.get(`/shops/${shopId}/vouchers`, { params })),

    // Body: { couponCodes: string[] }. BE đọc cart hiện tại của user → tính discount preview.
    previewDiscount: (couponCodes: string[]): Promise<PreviewDiscountResult> =>
        unwrap<PreviewDiscountResult>(apiClient.post('/checkout/preview-discount', { couponCodes })),

    // ── Seller dashboard (controller `/dashboard/vouchers`) ─────────────
    listForSeller: (params: ListDashboardParams = {}): Promise<PaginatedResult<Voucher>> =>
        unwrap<PaginatedResult<Voucher>>(apiClient.get('/dashboard/vouchers', { params })),

    createSeller: (payload: CreateSellerVoucherPayload): Promise<Voucher> =>
        unwrap<Voucher>(apiClient.post('/dashboard/vouchers', payload)),

    updateSeller: (id: string, payload: UpdateVoucherPayload): Promise<Voucher> =>
        unwrap<Voucher>(apiClient.patch(`/dashboard/vouchers/${id}`, payload)),

    deleteSeller: (id: string): Promise<{ ok: boolean }> =>
        unwrap<{ ok: boolean }>(apiClient.delete(`/dashboard/vouchers/${id}`)),

    statsSeller: (id: string): Promise<VoucherStats> =>
        unwrap<VoucherStats>(apiClient.get(`/dashboard/vouchers/${id}/stats`)),

    // ── Admin dashboard (controller `/admin/vouchers`) ──────────────────
    listForAdmin: (params: ListAdminParams = {}): Promise<PaginatedResult<Voucher>> =>
        unwrap<PaginatedResult<Voucher>>(apiClient.get('/admin/vouchers', { params })),

    createAdmin: (payload: CreateAdminVoucherPayload): Promise<Voucher> =>
        unwrap<Voucher>(apiClient.post('/admin/vouchers', payload)),

    updateAdmin: (id: string, payload: UpdateVoucherPayload): Promise<Voucher> =>
        unwrap<Voucher>(apiClient.patch(`/admin/vouchers/${id}`, payload)),

    deleteAdmin: (id: string): Promise<{ ok: boolean }> =>
        unwrap<{ ok: boolean }>(apiClient.delete(`/admin/vouchers/${id}`)),
};
