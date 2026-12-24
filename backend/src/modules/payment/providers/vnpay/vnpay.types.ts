// Typed query params VNPay redirect URL — sort alphabetical trước HMAC
export interface VNPayPaymentParams {
    vnp_Version: '2.1.0';
    vnp_Command: 'pay';
    vnp_TmnCode: string;
    vnp_Locale: 'vn' | 'en';
    vnp_CurrCode: 'VND' | 'USD';
    vnp_TxnRef: string; // Payment.id UUID
    vnp_OrderInfo: string;
    vnp_OrderType: 'other';
    vnp_Amount: string; // amount × 100, integer string
    vnp_ReturnUrl: string;
    vnp_IpAddr: string;
    vnp_CreateDate: string; // yyyyMMddHHmmss UTC+7
    vnp_ExpireDate: string;
    vnp_NotifyUrl?: string;
    [key: string]: string | undefined;
}

// Refund request body — VNPay dùng pipe-delimited HMAC, khác với redirect
export interface VNPayRefundParams {
    vnp_RequestId: string;
    vnp_Version: '2.1.0';
    vnp_Command: 'refund';
    vnp_TmnCode: string;
    vnp_TransactionType: '02' | '03'; // 02 = hoàn toàn phần, 03 = hoàn một phần
    vnp_TxnRef: string;
    vnp_Amount: string;
    vnp_TransactionNo: string;
    vnp_TransactionDate: string;
    vnp_CreateBy: string;
    vnp_CreateDate: string;
    vnp_IpAddr: string;
    vnp_OrderInfo: string;
    [key: string]: string;
}
