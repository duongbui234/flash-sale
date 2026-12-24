/**
 * Kết cục một lần gọi cổng hoàn tiền (spec SP4b §5.3, QĐ4b-12):
 *   - SUCCEEDED: cổng báo hoàn thành công rõ ràng;
 *   - DECLINED: cổng từ chối rõ ràng, không có tiền nào đi (hay request chưa gửi tới cổng) ⇒ được nhả số đã giữ;
 *   - UNKNOWN: mọi trường hợp còn lại (đang xử lý, có thể đã hoàn, mã lạ, timeout, lỗi mạng, thân không đọc được)
 *     ⇒ giữ REFUND PENDING, admin chốt tay.
 *
 * Danh sách từ chối là danh sách CHO PHÉP: mã nào không có ở đây đều là UNKNOWN.
 * Đối chiếu tài liệu chính thức ngày 2026-12-24:
 *   - VNPay, "Bảng mã lỗi API refund":
 *     https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr&refund.html
 *     00 "Yêu cầu thành công"; 02 "Mã định danh kết nối không hợp lệ"; 03 "Dữ liệu gửi sang không đúng định dạng";
 *     91 "Không tìm thấy giao dịch yêu cầu hoàn trả"; 95 "Giao dịch này không thành công bên VNPAY. VNPAY từ chối
 *     xử lý yêu cầu"; 97 "Checksum không hợp lệ". 94 "đã được gửi yêu cầu hoàn tiền trước đó, VNPAY đang xử lý"
 *     và 99 "Các lỗi khác" không nói là chưa xử lý ⇒ UNKNOWN.
 *   - MoMo, "List Result Codes": https://developers.momo.vn/v3/docs/payment/api/result-handling/resultcode/
 *     0 "Successful."; 11 "Access denied."; 12 "Unsupported API version"; 13 "Merchant authentication failed.";
 *     20 "Bad format request."; 21 "Request rejected due to invalid transaction amount."; 22 "The transaction amount
 *     is out of range."; 42 "Invalid orderId or orderId is not found."; 1080 "Refund attempt failed during the
 *     processing."; 1088 "Refund rejected. The original payment transaction is ineligible to be refunded".
 *     1081 "Refund rejected. The original transaction might have been refunded" ⇒ UNKNOWN (chủ dự án duyệt
 *     2026-12-24: giữ PENDING để admin kiểm). 1000/7000/7002/9000 đang xử lý, 40/41 trùng request, 99 lỗi không
 *     xác định, 8000 không có trong bảng ⇒ UNKNOWN.
 */
export type RefundOutcome = 'SUCCEEDED' | 'DECLINED' | 'UNKNOWN';

const VNPAY_DECLINED_CODES: ReadonlySet<string> = new Set(['02', '03', '91', '95', '97']);
const MOMO_DECLINED_CODES: ReadonlySet<number> = new Set([11, 12, 13, 20, 21, 22, 42, 1080, 1088]);

/** Phân loại `vnp_ResponseCode` của API refund VNPay. */
export function classifyVnpayRefund(code: string | undefined): RefundOutcome {
    if (code === '00') return 'SUCCEEDED';
    if (code !== undefined && VNPAY_DECLINED_CODES.has(code)) return 'DECLINED';
    return 'UNKNOWN';
}

/** Phân loại `resultCode` của API refund MoMo. */
export function classifyMomoRefund(code: number | undefined): RefundOutcome {
    if (code === 0) return 'SUCCEEDED';
    if (code !== undefined && MOMO_DECLINED_CODES.has(code)) return 'DECLINED';
    return 'UNKNOWN';
}

/** Breaker đang mở ⇒ opossum từ chối ngay, request chưa đi tới cổng. */
export function isCircuitOpenError(error: unknown): boolean {
    return (error as { code?: unknown } | null)?.code === 'EOPENBREAKER';
}
