export const REFUND_REASON_CODES = ['WRONG_ITEM', 'DAMAGED', 'NOT_AS_DESCRIBED', 'QUALITY_ISSUE', 'OTHER'] as const;
export type RefundReasonCode = (typeof REFUND_REASON_CODES)[number];

export const REFUND_REASON_LABELS: Record<RefundReasonCode, string> = {
    WRONG_ITEM: 'Sai sản phẩm',
    DAMAGED: 'Hàng hư hỏng',
    NOT_AS_DESCRIBED: 'Không đúng mô tả',
    QUALITY_ISSUE: 'Lỗi chất lượng',
    OTHER: 'Khác',
};

export type RefundRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface RefundRequest {
    id: string;
    orderId: string;
    userId: string;
    reasonCode: RefundReasonCode;
    reasonText: string;
    evidenceUrls: string[];
    status: RefundRequestStatus;
    adminNote: string | null;
    paymentId: string | null;
    refundedAmount: string | null;
    providerRefundId: string | null;
    createdAt: string;
    processedAt: string | null;
}

export interface RefundRequestList<T = RefundRequest> {
    items: T[];
    nextCursor: string | null;
}

export interface CreateRefundRequestPayload {
    reasonCode: RefundReasonCode;
    reasonText: string;
    evidenceUrls?: string[];
}

export interface RefundRequestAdminListItem extends RefundRequest {
    user: { id: string; email: string; name: string | null };
    order: {
        id: string;
        orderNumber: string;
        status: string;
        deliveredAt: string | null;
        totalPrice: string;
        payment: { id: string; provider: string; amount: string; status: string } | null;
    };
}

export interface RefundRequestAdminDetail extends RefundRequestAdminListItem {
    order: RefundRequestAdminListItem['order'] & {
        items: Array<{ id: string; name: string; quantity: number; unitPrice: string; thumbnailUrl: string | null }>;
    };
}
