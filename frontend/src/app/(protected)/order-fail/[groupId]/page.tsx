'use client';

import { use } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, ArrowUpRight, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { useOrdersByGroup } from '@/modules/order';
import { usePaymentStatus, getFailureMessage, useCreatePaymentMutation } from '@/modules/payment';
import { generateIdempotencyKey } from '@/lib/idempotency';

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
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="md" className="py-20 md:py-28 text-center">
                    <div className="mx-auto inline-flex h-16 w-16 items-center justify-center rounded-full bg-rust/15">
                        <AlertCircle className="h-7 w-7 text-rust" strokeWidth={2} />
                    </div>
                    <p className="eyebrow mt-8 text-rust">Thanh toán không thành công</p>
                    <h1 className="mt-4 font-display text-4xl md:text-6xl tracking-tight text-ink">
                        Tạm hoãn, không sao.
                    </h1>
                    <p className="mt-4 max-w-md mx-auto text-base leading-relaxed text-ash">
                        {failureMessage}
                    </p>
                </Container>
            </section>

            <Container size="md" className="py-12 md:py-16">
                {orders && orders.length > 0 && (
                    <article className="border border-haze bg-card px-6 py-5 mb-8">
                        <p className="eyebrow mb-3">Đơn hàng đang chờ</p>
                        <p className="text-sm text-ink">
                            {orders.length} đơn đang giữ chỗ trong khoảng 15 phút. Hãy thử thanh toán lại
                            để giữ đơn.
                        </p>
                        <p className="mt-3 font-mono tabular text-xs text-ash truncate">
                            {orders.map((o) => `#${o.orderNumber}`).join(' · ')}
                        </p>
                    </article>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                    {canRetry && (
                        <button
                            type="button"
                            onClick={handleRetry}
                            disabled={createPayment.isPending}
                            className="group inline-flex items-center justify-between gap-2 bg-ink px-5 py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                        >
                            <span className="inline-flex items-center gap-2">
                                <RotateCcw className="h-4 w-4" />
                                {createPayment.isPending ? 'Đang xử lý…' : 'Thử lại thanh toán'}
                            </span>
                            <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                        </button>
                    )}
                    <Link
                        href={ROUTES.CART}
                        className="group inline-flex items-center justify-between gap-2 border border-ink px-5 py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                    >
                        <span>Về giỏ hàng</span>
                        <ArrowUpRight className="h-4 w-4" />
                    </Link>
                </div>
            </Container>
        </div>
    );
}
