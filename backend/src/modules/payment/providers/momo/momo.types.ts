// Types theo MoMo Payment API v2 spec
// Doc: https://developers.momo.vn/v3/docs/payment/api/payment-method/onetime/

// ─── Create Payment ───────────────────────────────────────────

// Body POST /v2/gateway/api/create
export interface MoMoCreatePaymentRequest {
    partnerCode: string;
    requestId: string; // UUID v4 cho mỗi request — KHÁC orderId
    amount: number; // VND integer (MoMo không nhận decimal)
    orderId: string; // map về Payment.id
    orderInfo: string; // "Thanh toán đơn..."
    redirectUrl: string;
    ipnUrl: string;
    requestType: 'captureWallet' | 'payWithATM' | 'payWithCC';
    extraData: string; // base64 encoded JSON, có thể rỗng
    lang: 'vi' | 'en';
    signature: string;
}

// Response từ /v2/gateway/api/create
export interface MoMoCreatePaymentResponse {
    partnerCode: string;
    requestId: string;
    orderId: string;
    amount: number;
    responseTime: number;
    message: string;
    resultCode: number;
    payUrl?: string; // URL redirect cho user
    deeplink?: string; // Deep link mở app MoMo
    qrCodeUrl?: string; // URL QR code
    [key: string]: unknown;
}

// ─── IPN Webhook ──────────────────────────────────────────────

// Body POST từ MoMo về backend (callback)
export interface MoMoIpnPayload {
    partnerCode: string;
    orderId: string;
    requestId: string;
    amount: number;
    orderInfo: string;
    orderType: string;
    transId: number; // Provider transaction ID — long integer
    resultCode: number;
    message: string;
    payType: string;
    responseTime: number;
    extraData: string;
    signature: string;
    [key: string]: unknown;
}

// ─── Refund ───────────────────────────────────────────────────

// Body POST /v2/gateway/api/refund
export interface MoMoRefundRequest {
    partnerCode: string;
    orderId: string;
    requestId: string;
    amount: number;
    transId: number; // transId từ payment gốc
    lang: 'vi' | 'en';
    description: string;
    signature: string;
}

// Response từ /v2/gateway/api/refund
export interface MoMoRefundResponse {
    partnerCode: string;
    orderId: string;
    requestId: string;
    amount: number;
    transId: number; // transId của giao dịch refund
    resultCode: number;
    message: string;
    responseTime: number;
    [key: string]: unknown;
}

// ─── Query Transaction ────────────────────────────────────────

// Body POST /v2/gateway/api/query
export interface MoMoQueryRequest {
    partnerCode: string;
    requestId: string;
    orderId: string;
    lang: 'vi' | 'en';
    signature: string;
}

// Response từ /v2/gateway/api/query
export interface MoMoQueryResponse {
    partnerCode: string;
    orderId: string;
    requestId: string;
    extraData: string;
    amount: number;
    transId: number;
    payType: string;
    resultCode: number;
    refundTrans: unknown[];
    message: string;
    responseTime: number;
    [key: string]: unknown;
}
