export type PaymentStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'REFUNDED';
export type PaymentProvider = 'VNPAY' | 'MOMO' | 'MOCK';

// Alias để dùng trong UI (provider name là discriminator chính)
export type PaymentProviderName = PaymentProvider;

// Thông tin provider trả về từ GET /payments/providers
export interface PaymentProviderInfo {
    name: PaymentProviderName;
    displayName: string;
    logoUrl: string;
    enabled: boolean;
}

export interface PaymentDetail {
    id: string;
    groupId: string;
    status: PaymentStatus;
    provider: PaymentProvider;
    amount: string; // Decimal trả về dạng string
    refundedAmount: string;
    currencyCode: string;
    paidAt: string | null;
    failedAt: string | null;
    refundedAt: string | null;
    expiredAt: string;
    failureCode: string | null;
    createdAt: string;
}

export interface CreatePaymentResponse {
    paymentId: string;
    paymentUrl: string;
    amount: string;
    currencyCode: string;
    provider: PaymentProvider;
    expiredAt: string;
}
