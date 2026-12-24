import { Prisma } from 'src/generated/prisma/client';
import { PaymentProvider as PaymentProviderEnum } from 'src/generated/prisma/client';

// ─── Request DTOs (input to provider) ─────────────────────────

export interface CreatePaymentRequest {
    /** PK của Payment record — dùng làm vnp_TxnRef (idempotency tại provider) */
    paymentId: string;
    /** Số tiền VND/USD (Decimal — provider tự convert nếu cần × 100) */
    amount: Prisma.Decimal;
    currencyCode: 'VND' | 'USD';
    /** "Thanh toán 3 đơn: ORD123, ORD124, ORD125" — show ở provider page */
    orderDescription: string;
    /** Client IP — VNPay yêu cầu cho fraud detection */
    clientIpAddress: string;
    /** URL FE redirect SAU khi user pay xong (display only, không xử lý logic) */
    returnUrl: string;
    locale?: 'vn' | 'en';
    /**
     * Hạn thanh toán = `payments.expired_at` (đã kẹp không vượt hạn đơn, spec SP4b §5.2).
     * VNPay gửi làm `vnp_ExpireDate`; MoMo không gửi trường hạn (chỉ đặt hạn cục bộ).
     */
    expiresAt: Date;
}

export interface RefundRequest {
    paymentId: string;
    /** vnp_TransactionNo từ webhook gốc — provider cần để locate payment cũ */
    providerTxnId: string;
    /** Phase 8 luôn = payment.amount (full only). Phase 12 partial. */
    amount: Prisma.Decimal;
    /** Audit trail: "Buyer dispute, item bể vỡ" */
    reason: string;
    clientIpAddress: string;
    /** userId admin trigger refund — audit purpose */
    initiatedBy: string;
}

// ─── Response DTOs (output from provider) ─────────────────────

export interface CreatePaymentResult {
    /** URL redirect đến provider page */
    paymentUrl: string;
    /** Optional — VNPay không trả lúc create, Mock có */
    providerTxnId?: string;
    /** Optional — provider-side expiry (có thể khác app-side) */
    expiresAt?: Date;
}

export interface WebhookVerificationResult {
    /** HMAC signature pass? */
    isValid: boolean;
    /** vnp_TxnRef → map về Payment.id */
    paymentId: string;
    /** vnp_TransactionNo */
    providerTxnId: string;
    /** Đã chia 100 nếu VNPay (provider chuẩn hóa về VND) */
    amount: Prisma.Decimal;
    /** Business success (vnp_ResponseCode === '00' AND vnp_TransactionStatus === '00') */
    isSuccess: boolean;
    /** '00', '07', '24', '51', '75', ... — for failure analytics */
    responseCode: string;
    /** Full payload cho audit (PaymentTransaction.rawRequest) */
    rawData: Record<string, unknown>;
}

export interface RefundResult {
    success: boolean;
    /** Provider's refund transaction ID */
    providerRefundId?: string;
    errorCode?: string;
    errorMessage?: string;
    rawResponse: Record<string, unknown>;
}

export interface PaymentStatusResult {
    status: 'SUCCESS' | 'FAILED' | 'PENDING';
    rawResponse: Record<string, unknown>;
}

// ─── The Interface ─────────────────────────────────────────────

export interface IPaymentProvider {
    /** Tên provider — dùng cho Registry lookup. Match với PaymentProvider enum trong Prisma */
    readonly name: PaymentProviderEnum;

    /**
     * Tạo URL thanh toán cho user redirect.
     * @throws Provider error nếu API fail (caller phải catch + compensate).
     */
    createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult>;

    /**
     * Verify HMAC signature của webhook payload.
     * SYNCHRONOUS — chỉ tính HMAC, không I/O. Webhook timeout 15s, phải nhanh.
     */
    verifyWebhook(payload: Record<string, string>): WebhookVerificationResult;

    /**
     * Hoàn tiền cho 1 payment đã COMPLETED.
     * Idempotent ở provider level: gọi 2 lần với cùng providerTxnId → kết quả giống nhau.
     * @throws KHÔNG throw — luôn return RefundResult với success: false nếu fail.
     */
    refund(request: RefundRequest): Promise<RefundResult>;

    /**
     * Query provider transaction status — dùng cho reconciliation cron (Phase 13).
     */
    getPaymentStatus(providerTxnId: string): Promise<PaymentStatusResult>;
}
