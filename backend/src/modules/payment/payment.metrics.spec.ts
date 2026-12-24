import { describe, it, expect } from '@jest/globals';
import { register } from 'prom-client';
import { PaymentMetrics } from './payment.metrics';

describe('PaymentMetrics', () => {
    it('đăng ký counter payment_late_success_total{provider, reason} vào registry mặc định', async () => {
        const metrics = new PaymentMetrics();

        metrics.lateSuccess.inc({ provider: 'VNPAY', reason: 'payment_expired' });

        const out = await register.getSingleMetricAsString('payment_late_success_total');
        expect(out).toContain('# TYPE payment_late_success_total counter');
        expect(out).toContain('payment_late_success_total{provider="VNPAY",reason="payment_expired"} 1');
    });
});
