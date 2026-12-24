import { describe, it, expect } from '@jest/globals';
import { register } from 'prom-client';
import { PaymentMetrics } from './payment.metrics';

describe('PaymentMetrics', () => {
    it('đăng ký counter payment_late_success_total{provider, reason} và refund_unknown_outcome_total{provider} vào registry mặc định', async () => {
        const metrics = new PaymentMetrics();

        metrics.lateSuccess.inc({ provider: 'VNPAY', reason: 'payment_expired' });

        const out = await register.getSingleMetricAsString('payment_late_success_total');
        expect(out).toContain('# TYPE payment_late_success_total counter');
        expect(out).toContain('payment_late_success_total{provider="VNPAY",reason="payment_expired"} 1');

        // Cùng instance (đăng ký hai lần vào registry mặc định sẽ ném): counter kết quả hoàn không rõ.
        metrics.refundUnknownOutcome.inc({ provider: 'MOMO' });
        const unknown = await register.getSingleMetricAsString('refund_unknown_outcome_total');
        expect(unknown).toContain('# TYPE refund_unknown_outcome_total counter');
        expect(unknown).toContain('refund_unknown_outcome_total{provider="MOMO"} 1');
    });
});
