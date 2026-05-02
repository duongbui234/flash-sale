'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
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
            <div className="max-w-[600px] mx-auto p-8 text-center">
                <p>paymentId không hợp lệ</p>
            </div>
        );
    }

    const elapsed = seconds;
    const isStuck = elapsed > 30;

    return (
        <div className="max-w-[600px] mx-auto p-4 min-h-[80vh] flex items-center justify-center">
            <Card className="p-8 text-center w-full">
                <Loader2 className="h-12 w-12 animate-spin mx-auto mb-4 text-primary" />
                <h2 className="text-xl font-semibold mb-2">
                    Đang xử lý thanh toán mô phỏng...
                </h2>
                <p className="text-muted-foreground text-sm mb-4">
                    Mock provider sẽ tự động xác nhận sau vài giây.
                </p>
                <p className="text-xs text-muted-foreground font-mono">
                    Đã đợi: {elapsed}s
                </p>
                {isStuck && (
                    <p className="text-xs text-destructive mt-4">
                        Lâu hơn dự kiến — kiểm tra console hoặc refresh trang.
                    </p>
                )}
            </Card>
        </div>
    );
}
