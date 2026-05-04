'use client';

import { useState } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAdminRefundRequestQuery } from '../hooks/useAdminRefundRequestQuery';
import { useApproveRefundRequestMutation } from '../hooks/useApproveRefundRequestMutation';
import { useRejectRefundRequestMutation } from '../hooks/useRejectRefundRequestMutation';
import { REFUND_REASON_LABELS } from '../types/refund.types';
import { RefundRequestStatusBadge } from './RefundRequestStatusBadge';

interface Props {
    requestId: string | undefined;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

const formatVND = (amount: string | number | undefined) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount ?? 0));

function getErrorMessage(err: unknown) {
    return err instanceof Error ? err.message : 'Có lỗi xảy ra';
}

export function AdminRefundRequestDetailModal({ requestId, open, onOpenChange }: Props) {
    const { data, isLoading } = useAdminRefundRequestQuery(requestId, open);
    const approveMutation = useApproveRefundRequestMutation();
    const rejectMutation = useRejectRefundRequestMutation();
    const [mode, setMode] = useState<'idle' | 'rejecting'>('idle');
    const [adminNote, setAdminNote] = useState('');

    const reset = () => {
        setMode('idle');
        setAdminNote('');
    };

    const handleApprove = () => {
        if (!data) return;
        const amount = data.order.payment?.amount ?? data.order.totalPrice;
        const provider = data.order.payment?.provider ?? 'provider';
        if (!window.confirm(`Xác nhận hoàn ${formatVND(amount)} qua ${provider}?`)) return;

        approveMutation.mutate(
            { id: data.id, adminNote: adminNote || undefined },
            {
                onSuccess: () => {
                    toast.success('Đã duyệt yêu cầu hoàn tiền');
                    onOpenChange(false);
                    reset();
                },
                onError: (err) => toast.error(getErrorMessage(err)),
            },
        );
    };

    const handleReject = () => {
        if (!data) return;
        if (adminNote.length < 10) {
            toast.error('Lý do từ chối tối thiểu 10 ký tự');
            return;
        }
        rejectMutation.mutate(
            { id: data.id, adminNote },
            {
                onSuccess: () => {
                    toast.success('Đã từ chối yêu cầu');
                    onOpenChange(false);
                    reset();
                },
                onError: (err) => toast.error(getErrorMessage(err)),
            },
        );
    };

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                onOpenChange(next);
                if (!next) reset();
            }}
        >
            <DialogContent className="max-h-[82vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Yêu cầu hoàn tiền</DialogTitle>
                </DialogHeader>

                {isLoading || !data ? (
                    <div className="py-8 text-center text-muted-foreground">Đang tải...</div>
                ) : (
                    <div className="space-y-5">
                        <div className="flex items-center justify-between gap-3">
                            <div>
                                <div className="text-xs text-muted-foreground">Đơn hàng</div>
                                <div className="font-mono text-sm">#{data.order.orderNumber}</div>
                            </div>
                            <RefundRequestStatusBadge status={data.status} />
                        </div>

                        <section>
                            <h3 className="mb-2 font-medium">Khách hàng</h3>
                            <div className="text-sm">{data.user.name || data.user.email}</div>
                            <div className="text-xs text-muted-foreground">{data.user.email}</div>
                        </section>

                        <section>
                            <h3 className="mb-2 font-medium">Đơn hàng</h3>
                            <div className="space-y-2">
                                {data.order.items.map((item) => (
                                    <div key={item.id} className="flex items-center gap-3 rounded-lg border p-2 text-sm">
                                        {item.thumbnailUrl && (
                                            <Image
                                                src={item.thumbnailUrl}
                                                alt={item.name}
                                                width={44}
                                                height={44}
                                                className="rounded object-cover"
                                            />
                                        )}
                                        <div className="min-w-0 flex-1 truncate">{item.name}</div>
                                        <div>x{item.quantity}</div>
                                        <div className="font-medium">{formatVND(item.unitPrice)}</div>
                                    </div>
                                ))}
                            </div>
                            <div className="mt-2 text-xs text-muted-foreground">
                                Tổng payment:{' '}
                                <span className="font-medium text-foreground">
                                    {formatVND(data.order.payment?.amount ?? data.order.totalPrice)}
                                </span>
                            </div>
                        </section>

                        <section>
                            <h3 className="mb-2 font-medium">Lý do hoàn tiền</h3>
                            <div className="text-sm font-medium">{REFUND_REASON_LABELS[data.reasonCode]}</div>
                            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{data.reasonText}</p>
                            {data.evidenceUrls.length > 0 && (
                                <div className="mt-3 grid grid-cols-3 gap-2">
                                    {data.evidenceUrls.map((url) => (
                                        <a
                                            key={url}
                                            href={url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="relative block aspect-square overflow-hidden rounded-lg border"
                                        >
                                            <Image src={url} alt="Evidence" fill className="object-cover" />
                                        </a>
                                    ))}
                                </div>
                            )}
                        </section>

                        {data.status !== 'PENDING' && data.adminNote && (
                            <section>
                                <h3 className="mb-2 font-medium">Ghi chú admin</h3>
                                <p className="text-sm text-muted-foreground">{data.adminNote}</p>
                            </section>
                        )}

                        {data.status === 'PENDING' && mode === 'rejecting' && (
                            <div className="space-y-2">
                                <Label htmlFor="reject-note">Lý do từ chối *</Label>
                                <Textarea
                                    id="reject-note"
                                    value={adminNote}
                                    onChange={(e) => setAdminNote(e.target.value)}
                                    rows={3}
                                    placeholder="Tối thiểu 10 ký tự"
                                />
                            </div>
                        )}
                    </div>
                )}

                {data?.status === 'PENDING' && (
                    <DialogFooter>
                        {mode === 'rejecting' ? (
                            <>
                                <Button variant="outline" onClick={reset}>
                                    Hủy
                                </Button>
                                <Button variant="destructive" onClick={handleReject} disabled={rejectMutation.isPending}>
                                    {rejectMutation.isPending ? 'Đang xử lý...' : 'Xác nhận từ chối'}
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button variant="destructive" onClick={() => setMode('rejecting')}>
                                    Từ chối
                                </Button>
                                <Button onClick={handleApprove} disabled={approveMutation.isPending}>
                                    {approveMutation.isPending ? 'Đang xử lý...' : 'Duyệt'}
                                </Button>
                            </>
                        )}
                    </DialogFooter>
                )}
            </DialogContent>
        </Dialog>
    );
}
