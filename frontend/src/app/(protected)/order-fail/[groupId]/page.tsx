'use client';

import { use } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ROUTES } from '@/config/routes';
import { useOrdersByGroup } from '@/modules/order';
import { usePaymentStatus, getFailureMessage, useCreatePaymentMutation } from '@/modules/payment';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { toast } from 'sonner';

interface PageProps {
    params: Promise<{ groupId: string }>;
}

export default function OrderFailPage({ params }: PageProps) {
    const { groupId } = use(params);
    const searchParams = useSearchParams();
    const router = useRouter();

    const paymentId = searchParams.get('paymentId') ?? undefined;
    const reasonFromQuery = searchParams.get('reason');

    const { data: orders } = useOrdersByGroup(groupId);
    const { data: payment } = usePaymentStatus(paymentId);
    const createPayment = useCreatePaymentMutation();

    const failureMessage = getFailureMessage(payment?.failureCode || reasonFromQuery);
    const canRetry = !payment || payment.status === 'PENDING' || payment.status === 'FAILED';

    const handleRetry = async () => {
        try {
            const idempotencyKey = generateIdempotencyKey();
            const result = await createPayment.mutateAsync({
                input: {
                    groupId,
                    provider: payment?.provider ?? 'VNPAY',
                    returnUrl: `${window.location.origin}${ROUTES.PAYMENT.RESULT}`,
                },
                idempotencyKey,
            });

            if (result.provider === 'MOCK') {
                router.push(ROUTES.PAYMENT.MOCK_PENDING(result.paymentId));
            } else {
                window.location.href = result.paymentUrl;
            }
        } catch {
            toast.error('Không thể tạo lại thanh toán');
        }
    };

    return (
        <div className="max-w-[600px] mx-auto p-4">
            <div className="text-center py-8">
                <XCircle className="h-16 w-16 mx-auto text-destructive mb-4" />
                <h1 className="text-2xl font-bold mb-2">Thanh toán không thành công</h1>
            </div>

            <Card className="p-4 bg-destructive/5 border-destructive/30 mb-4">
                <p className="text-sm">{failureMessage}</p>
            </Card>

            {orders && orders.length > 0 && (
                <Card className="mb-4">
                    <CardContent className="p-4">
                        <div className="text-sm font-medium mb-2">
                            Đơn hàng đang chờ ({orders.length})
                        </div>
                        <div className="text-xs text-muted-foreground">
                            {orders.map((o) => o.orderNumber).join(', ')}
                        </div>
                    </CardContent>
                </Card>
            )}

            <div className="space-y-2">
                {canRetry && (
                    <Button
                        size="lg"
                        className="w-full"
                        onClick={handleRetry}
                        disabled={createPayment.isPending}
                    >
                        {createPayment.isPending ? 'Đang xử lý...' : 'Thử lại thanh toán'}
                    </Button>
                )}
                <Button variant="outline" size="lg" className="w-full">
                    <Link href={ROUTES.CART}>Quay lại giỏ hàng</Link>
                </Button>
            </div>
        </div>
    );
}
