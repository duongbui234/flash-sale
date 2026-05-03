'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCreateRefundRequestMutation } from '../hooks/useCreateRefundRequestMutation';
import { REFUND_REASON_CODES, REFUND_REASON_LABELS, type RefundReasonCode } from '../types/refund.types';

interface Props {
    orderId: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

function getErrorMessage(err: unknown) {
    return err instanceof Error ? err.message : 'Có lỗi xảy ra';
}

export function RefundRequestModal({ orderId, open, onOpenChange }: Props) {
    const [reasonCode, setReasonCode] = useState<RefundReasonCode | ''>('');
    const [reasonText, setReasonText] = useState('');
    const [evidenceText, setEvidenceText] = useState('');
    const mutation = useCreateRefundRequestMutation(orderId);

    const reset = () => {
        setReasonCode('');
        setReasonText('');
        setEvidenceText('');
    };

    const submit = () => {
        if (!reasonCode) {
            toast.error('Vui lòng chọn lý do');
            return;
        }
        if (reasonText.length < 10 || reasonText.length > 500) {
            toast.error('Mô tả phải từ 10-500 ký tự');
            return;
        }

        const evidenceUrls = evidenceText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 5);

        mutation.mutate(
            { reasonCode, reasonText, evidenceUrls },
            {
                onSuccess: () => {
                    toast.success('Yêu cầu đã gửi, admin sẽ phản hồi');
                    onOpenChange(false);
                    reset();
                },
                onError: (err) => toast.error(getErrorMessage(err)),
            },
        );
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Yêu cầu hoàn tiền</DialogTitle>
                </DialogHeader>

                <div className="space-y-4">
                    <div className="space-y-2">
                        <Label htmlFor="refund-reason">Lý do *</Label>
                        <select
                            id="refund-reason"
                            value={reasonCode}
                            onChange={(e) => setReasonCode(e.target.value as RefundReasonCode)}
                            className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                            <option value="">Chọn lý do</option>
                            {REFUND_REASON_CODES.map((code) => (
                                <option key={code} value={code}>
                                    {REFUND_REASON_LABELS[code]}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="refund-reason-text">Mô tả chi tiết *</Label>
                        <Textarea
                            id="refund-reason-text"
                            value={reasonText}
                            onChange={(e) => setReasonText(e.target.value)}
                            placeholder="Mô tả vấn đề (10-500 ký tự)"
                            rows={4}
                        />
                        <div className="text-xs text-muted-foreground">{reasonText.length}/500</div>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="refund-evidence">Ảnh chứng cứ (tối đa 5 URL)</Label>
                        <Textarea
                            id="refund-evidence"
                            value={evidenceText}
                            onChange={(e) => setEvidenceText(e.target.value)}
                            placeholder="Mỗi URL 1 dòng"
                            rows={3}
                        />
                        <p className="text-xs text-muted-foreground">
                            TODO fast-follow: thay bằng ImageUploader khi upload module có reusable component.
                        </p>
                    </div>
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        Hủy
                    </Button>
                    <Button onClick={submit} disabled={mutation.isPending}>
                        {mutation.isPending ? 'Đang gửi...' : 'Gửi yêu cầu'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
