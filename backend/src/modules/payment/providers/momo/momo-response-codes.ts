// MoMo result code mapping — chuyển code thành business status + message tiếng Việt
// Source: MoMo developer docs v2

export type MoMoResultStatus = 'SUCCESS' | 'FAILED' | 'PENDING';

export interface MoMoResponseCodeInfo {
    status: MoMoResultStatus;
    vi: string;
}

// Mapping resultCode → message + business status
export const MOMO_RESPONSE_CODE_MAP: Record<number, MoMoResponseCodeInfo> = {
    0: { status: 'SUCCESS', vi: 'Giao dịch thành công' },
    9000: { status: 'PENDING', vi: 'Giao dịch đã được xác nhận, đang xử lý' },
    8000: { status: 'PENDING', vi: 'Giao dịch đang được xử lý' },
    7000: { status: 'PENDING', vi: 'Giao dịch đã khởi tạo, chờ người dùng xác nhận' },
    1000: { status: 'PENDING', vi: 'Giao dịch yêu cầu xác thực' },
    1001: { status: 'FAILED', vi: 'Giao dịch thất bại do số dư không đủ' },
    1002: { status: 'FAILED', vi: 'Giao dịch bị từ chối bởi nhà phát hành' },
    1003: { status: 'FAILED', vi: 'Giao dịch đã bị huỷ' },
    1004: { status: 'FAILED', vi: 'Số tiền vượt hạn mức thanh toán' },
    1005: { status: 'FAILED', vi: 'URL hoặc QR code đã hết hạn' },
    1006: { status: 'FAILED', vi: 'Người dùng từ chối xác nhận thanh toán' },
    2019: { status: 'FAILED', vi: 'Không tìm thấy đơn hàng' },
    4001: { status: 'FAILED', vi: 'Chữ ký không hợp lệ' },
};

// Lấy message tiếng Việt theo resultCode
export function getMoMoErrorMessage(code: number): string {
    return MOMO_RESPONSE_CODE_MAP[code]?.vi ?? `Mã lỗi MoMo không xác định: ${code}`;
}

// Chỉ resultCode = 0 mới là final success
// 9000/8000/7000 là PENDING — chờ IPN final
export function isSuccessCode(code: number): boolean {
    return code === 0;
}
