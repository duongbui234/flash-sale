'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useCancelOrderMutation } from '../hooks/useCancelOrderMutation';

interface Props {
    orderId: string;
    open: boolean;
    onClose: () => void;
}

export function CancelOrderModal({ orderId, open, onClose }: Props) {
    const [reason, setReason] = useState('');
    const mutation = useCancelOrderMutation(orderId);

    const onSubmit = () => {
        if (reason.trim().length === 0) return;
        mutation.mutate(
            { reason: reason.trim() },
            {
                onSuccess: () => {
                    setReason('');
                    onClose();
                },
            },
        );
    };

    return (
        <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Huỷ đơn hàng</DialogTitle>
                </DialogHeader>
                <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                        Bạn có chắc muốn huỷ đơn này? Hành động không thể hoàn tác.
                    </p>
                    <div>
                        <Label htmlFor="cancel-reason">Lý do</Label>
                        <Textarea
                            id="cancel-reason"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            rows={3}
                            placeholder="Vui lòng cho biết lý do huỷ"
                            maxLength={500}
                        />
                        <p className="text-xs text-muted-foreground mt-1">{reason.length}/500</p>
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
                        Đóng
                    </Button>
                    <Button
                        variant="destructive"
                        onClick={onSubmit}
                        disabled={reason.trim().length === 0 || mutation.isPending}
                    >
                        {mutation.isPending ? 'Đang huỷ...' : 'Tôi xác nhận huỷ'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
