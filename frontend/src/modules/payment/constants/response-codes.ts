export const VNPAY_RESPONSE_VI: Record<string, string> = {
    '00': 'Giao dịch thành công',
    '07': 'Trừ tiền thành công, nghi vấn gian lận. Liên hệ ngân hàng.',
    '09': 'Thẻ chưa đăng ký Internet Banking. Liên hệ ngân hàng.',
    '10': 'Xác thực thẻ sai quá 3 lần.',
    '11': 'Hết hạn thanh toán. Vui lòng thử lại.',
    '12': 'Thẻ bị khoá.',
    '13': 'Sai mật khẩu OTP.',
    '24': 'Bạn đã huỷ giao dịch.',
    '51': 'Tài khoản không đủ số dư.',
    '65': 'Vượt hạn mức giao dịch trong ngày.',
    '75': 'Ngân hàng đang bảo trì. Vui lòng thử lại sau.',
    '79': 'Sai mật khẩu thanh toán quá số lần quy định.',
    '99': 'Lỗi không xác định.',
    TIMEOUT: 'Đơn hàng đã hết hạn (15 phút).',
    PROVIDER_ERROR: 'Lỗi cổng thanh toán. Vui lòng thử lại.',
    NO_ORDERS_FOUND: 'Đơn hàng không tồn tại.',
};

export function getFailureMessage(code: string | null | undefined): string {
    if (!code) return 'Thanh toán thất bại. Vui lòng liên hệ support.';
    return VNPAY_RESPONSE_VI[code] || `Thanh toán thất bại (mã ${code}).`;
}
