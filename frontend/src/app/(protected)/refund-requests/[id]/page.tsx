'use client';

import { use } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import {
    REFUND_REASON_LABELS,
    RefundRequestStatusBadge,
    useCancelRefundRequestMutation,
    useRefundRequestQuery,
} from '@/modules/refund';

interface PageProps {
    params: Promise<{ id: string }>;
}

export default function RefundRequestDetailPage({ params }: PageProps) {
    const { id } = use(params);
    const { data, isLoading } = useRefundRequestQuery(id);
    const cancelMutation = useCancelRefundRequestMutation();

    if (isLoading) {
        return (
            <Container size="md" className="py-14 space-y-4">
                <div className="h-8 w-1/3 animate-pulse bg-haze-soft" />
                <div className="h-48 animate-pulse bg-haze-soft" />
            </Container>
        );
    }

    if (!data) {
        return (
            <Container size="md" className="py-24 text-center">
                <p className="font-display text-3xl text-ink mb-2">Không tìm thấy</p>
                <p className="text-sm text-ash">Yêu cầu hoàn tiền không tồn tại.</p>
            </Container>
        );
    }

    return (
        <Container size="md" className="py-10 md:py-14 space-y-6">
            <Link
                href="/refund-requests/me"
                className="group inline-flex items-center gap-1.5 text-sm text-ash hover:text-ink transition-colors"
            >
                <ChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
                Yêu cầu của tôi
            </Link>

            <header className="flex items-end justify-between gap-3">
                <div>
                    <p className="eyebrow">Yêu cầu hoàn tiền</p>
                    <h1 className="mt-2 font-display text-3xl md:text-4xl text-ink tracking-tight">
                        Chi tiết yêu cầu
                    </h1>
                </div>
                <RefundRequestStatusBadge status={data.status} />
            </header>

            <section className="border border-haze bg-card">
                <div className="grid divide-y divide-haze-soft">
                    <div className="px-6 py-5 space-y-1">
                        <p className="eyebrow">Đơn hàng</p>
                        <p className="font-mono tabular text-sm text-ink">
                            #{data.orderId.slice(0, 8).toUpperCase()}…
                        </p>
                    </div>
                    <div className="px-6 py-5 space-y-1">
                        <p className="eyebrow">Lý do</p>
                        <p className="text-sm font-medium text-ink">
                            {REFUND_REASON_LABELS[data.reasonCode]}
                        </p>
                    </div>
                    <div className="px-6 py-5 space-y-2">
                        <p className="eyebrow">Mô tả từ bạn</p>
                        <p className="text-sm text-ink whitespace-pre-wrap leading-relaxed">
                            {data.reasonText}
                        </p>
                    </div>
                    {data.adminNote && (
                        <div className="px-6 py-5 space-y-2 bg-bone">
                            <p className="eyebrow">Phản hồi từ admin</p>
                            <p className="text-sm text-ink whitespace-pre-wrap leading-relaxed">
                                {data.adminNote}
                            </p>
                        </div>
                    )}
                </div>
            </section>

            {data.status === 'PENDING' && (
                <button
                    type="button"
                    onClick={() => cancelMutation.mutate(data.id)}
                    disabled={cancelMutation.isPending}
                    className="w-full border border-rust px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-rust hover:bg-rust hover:text-bone transition-colors disabled:opacity-40"
                >
                    {cancelMutation.isPending ? 'Đang huỷ…' : 'Huỷ yêu cầu'}
                </button>
            )}
        </Container>
    );
}
