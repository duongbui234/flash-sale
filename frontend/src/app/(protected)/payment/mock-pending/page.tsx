'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { usePaymentStatus } from '@/modules/payment';

export default function MockPendingPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const paymentId = searchParams.get('paymentId');
    const [seconds, setSeconds] = useState(0);

    const { data: payment } = usePaymentStatus(paymentId ?? undefined);

    useEffect(() => {
        const interval = setInterval(() => setSeconds((s) => s + 1), 1000);
        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        if (!payment) return;
        if (payment.status === 'COMPLETED') {
            router.replace(ROUTES.ORDER.SUCCESS(payment.groupId));
        } else if (['FAILED', 'EXPIRED'].includes(payment.status)) {
            const url = `${ROUTES.ORDER.FAIL(payment.groupId)}?paymentId=${payment.id}`;
            router.replace(url);
        }
    }, [payment, router]);

    if (!paymentId) {
        return (
            <Container size="sm" className="py-24 text-center">
                <p className="font-display text-2xl text-rust">paymentId không hợp lệ</p>
            </Container>
        );
    }

    const isStuck = seconds > 30;

    return (
        <Container size="sm" className="min-h-[60vh] flex items-center justify-center py-20">
            <div className="text-center max-w-md">
                <Loader2 className="h-10 w-10 animate-spin mx-auto mb-6 text-ink" strokeWidth={1.5} />
                <p className="eyebrow">Mock provider</p>
                <h1 className="mt-3 font-display text-3xl text-ink tracking-tight">
                    Đang giả lập thanh toán…
                </h1>
                <p className="mt-3 text-sm text-ash">
                    Mock provider sẽ tự động xác nhận sau vài giây.
                </p>
                <p className="mt-6 font-mono tabular text-xs text-ash">
                    Đã đợi: {seconds}s
                </p>
                {isStuck && (
                    <p className="mt-4 text-xs text-rust">
                        Lâu hơn dự kiến — kiểm tra console hoặc refresh trang.
                    </p>
                )}
            </div>
        </Container>
    );
}
