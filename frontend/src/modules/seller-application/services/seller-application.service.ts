import { apiClient } from '@/shared/lib/api';

export interface ApplySellerDto {
    shopName: string;
    description?: string;
    taxCode?: string;
}

export interface RejectSellerDto {
    reason: string;
}

export interface SellerApplication {
    id: string;
    userId: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    shopName: string;
    description: string | null;
    taxCode: string | null;
    rejectReason: string | null;
    createdAt: string;
    updatedAt: string;
    reviewedBy: string | null;
    reviewedAt: string | null;
}

export const sellerApplicationApi = {
    apply: (data: ApplySellerDto) =>
        apiClient.post<{ application: SellerApplication }>('/seller-application/apply', data),

    getMyApplication: () =>
        apiClient.get<{ application: SellerApplication | null }>('/seller-application/me'),

    getPending: () =>
        apiClient.get<{ applications: SellerApplication[] }>('/seller-application/pending'),

    
    approve: (id: string) =>
        apiClient.patch<{ success: boolean; newShop: unknown }>(`/seller-application/${id}/approve`),

    reject: (id: string, data: RejectSellerDto) =>
        apiClient.patch<{ success: boolean }>(`/seller-application/${id}/reject`, data),
};
