// VNPay response code mapping — chuyển code thành business status + message tiếng Việt
// Source: VNPay sandbox docs

export type VNPayResponseStatus = 'SUCCESS' | 'FAILED' | 'EXPIRED' | 'PENDING';

export interface VNPayResponseCodeInfo {
    status: VNPayResponseStatus;
    vi: string;
    retry: boolean;
    flag?: 'FRAUD_REVIEW' | 'CONTACT_SUPPORT';
    action?: 'RETRY_LATER';
}

export const VNPAY_RESPONSE_CODE_MAP: Record<string, VNPayResponseCodeInfo> = {
    '00': { status: 'SUCCESS', vi: 'Giao dịch thành công', retry: false },
    '07': { status: 'FAILED', vi: 'Trừ tiền thành công, nghi vấn gian lận', retry: false, flag: 'FRAUD_REVIEW' },
    '09': { status: 'FAILED', vi: 'Thẻ chưa đăng ký InternetBanking', retry: false },
    '10': { status: 'FAILED', vi: 'Xác thực thẻ sai quá 3 lần', retry: false },
    '11': { status: 'EXPIRED', vi: 'Hết hạn chờ thanh toán', retry: true },
    '12': { status: 'FAILED', vi: 'Thẻ bị khoá', retry: false },
    '13': { status: 'FAILED', vi: 'Sai mật khẩu OTP', retry: true },
    '24': { status: 'FAILED', vi: 'Khách hàng huỷ giao dịch', retry: true },
    '51': { status: 'FAILED', vi: 'Tài khoản không đủ số dư', retry: true },
    '65': { status: 'FAILED', vi: 'Vượt hạn mức giao dịch trong ngày', retry: true },
    '75': { status: 'PENDING', vi: 'Ngân hàng đang bảo trì', retry: true, action: 'RETRY_LATER' },
    '79': { status: 'FAILED', vi: 'Sai mật khẩu thanh toán quá số lần', retry: false },
    '99': { status: 'FAILED', vi: 'Lỗi không xác định', retry: false, flag: 'CONTACT_SUPPORT' },
};

export function getVNPayResponseInfo(code: string): VNPayResponseCodeInfo {
    return (
        VNPAY_RESPONSE_CODE_MAP[code] ?? {
            status: 'FAILED',
            vi: `Mã phản hồi không xác định: ${code}`,
            retry: false,
            flag: 'CONTACT_SUPPORT',
        }
    );
}
