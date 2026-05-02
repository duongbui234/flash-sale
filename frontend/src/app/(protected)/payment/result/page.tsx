'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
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

            // 1. Quick verify qua BE return endpoint (HMAC anti-phishing)
            try {
                await apiClient.get('/webhooks/vnpay/return', {
                    params: Object.fromEntries(searchParams.entries()),
                });
            } catch {
                // Verify fail không critical — vẫn redirect dựa trên payment status
            }

            // 2. Fetch payment để lấy groupId + status
            try {
                const payment = await paymentService.get(paymentId);
                const isSuccess = responseCode === '00' && payment.status === 'COMPLETED';

                // Display brief 1s rồi redirect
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
        <div className="max-w-[600px] mx-auto p-4 min-h-[80vh] flex items-center justify-center">
            <Card className="p-8 text-center w-full">
                <Loader2 className="h-12 w-12 animate-spin mx-auto mb-4 text-primary" />
                <p className="text-sm text-muted-foreground">Đang xử lý kết quả thanh toán...</p>
            </Card>
        </div>
    );
}
