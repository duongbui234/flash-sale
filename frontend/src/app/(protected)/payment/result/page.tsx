'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { apiClient } from '@/shared/lib/api';
import { ROUTES } from '@/config/routes';
import { paymentService } from '@/modules/payment';

export default function PaymentResultPage() {
    const router = useRouter();
    const searchParams = useSearchParams();

    useEffect(() => {
        async function processReturn() {
            const paymentId = searchParams.get('vnp_TxnRef');
            const responseCode = searchParams.get('vnp_ResponseCode');

            if (!paymentId) {
                router.replace(ROUTES.HOME);
                return;
            }

            try {
                await apiClient.get('/webhooks/vnpay/return', {
                    params: Object.fromEntries(searchParams.entries()),
                });
            } catch {
                /* HMAC verify failure isn't blocking — proceed by payment status */
            }

            try {
                const payment = await paymentService.get(paymentId);
                const isSuccess =
                    responseCode === '00' && payment.status === 'COMPLETED';
                setTimeout(() => {
                    if (isSuccess) {
                        router.replace(ROUTES.ORDER.SUCCESS(payment.groupId));
                    } else {
                        router.replace(
                            `${ROUTES.ORDER.FAIL(payment.groupId)}?paymentId=${paymentId}&reason=${responseCode || ''}`,
                        );
                    }
                }, 1000);
            } catch {
                router.replace(ROUTES.HOME);
            }
        }
        processReturn();
    }, [router, searchParams]);

    return (
        <Container size="sm" className="min-h-[60vh] flex items-center justify-center py-20">
            <div className="text-center">
                <Loader2 className="h-10 w-10 animate-spin mx-auto mb-6 text-ink" strokeWidth={1.5} />
                <p className="eyebrow">Đang xử lý</p>
                <h1 className="mt-3 font-display text-3xl text-ink tracking-tight">
                    Đang xác minh thanh toán…
                </h1>
                <p className="mt-3 text-sm text-ash max-w-xs mx-auto">
                    Vui lòng không đóng tab. Chúng tôi đang xác nhận giao dịch với cổng thanh toán.
                </p>
            </div>
        </Container>
    );
}
