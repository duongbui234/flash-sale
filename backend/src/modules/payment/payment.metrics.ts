import { Injectable } from '@nestjs/common';
import { Counter, register } from 'prom-client';

/**
 * Metric của luồng thanh toán (registry mặc định ⇒ lộ ở `/api/v1/metrics`).
 */
@Injectable()
export class PaymentMetrics {
    /**
     * Cổng báo thanh toán thành công khi không còn thu tiền được bình thường (spec SP4b §5.2):
     * payment bị gắn `metadata.needsRefund` để admin hoàn tay.
     *   - `reason=order_not_pending`: payment PENDING sang COMPLETED nhưng có đơn trong nhóm đã rời PENDING;
     *   - `reason=payment_expired` | `payment_failed`: payment đã EXPIRED / FAILED, giữ nguyên trạng thái.
     */
    readonly lateSuccess = new Counter({
        name: 'payment_late_success_total',
        help: 'Successful provider confirmations that arrived too late and need a manual refund',
        labelNames: ['provider', 'reason'] as const,
        registers: [register],
    });
}
