'use client';

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { CountdownTimer } from '@/components/flash-sale/CountdownTimer';
import { Loader2 } from 'lucide-react';

// ============================================================================
// CheckoutReadyDialog — modal khi user nhận event 'checkout_ready'.
// Show countdown 5 phút (token TTL) + nút Confirm purchase.
//
// `expiresAt` được tính ở caller (1 lần khi nhận WS event) để giữ component này
// pure — không gọi Date.now() trong render.
// ============================================================================

interface CheckoutReadyDialogProps {
    open: boolean;
    onClose: () => void;
    onConfirm: () => void;
    isConfirming: boolean;
    /** Thời điểm hết hạn token — caller tính 1 lần khi nhận event. Null = chưa active. */
    expiresAt: Date | null;
    skuLabel: string;
    flashSalePrice: string;
}

export function CheckoutReadyDialog({
    open,
    onClose,
    onConfirm,
    isConfirming,
    expiresAt,
    skuLabel,
    flashSalePrice,
}: CheckoutReadyDialogProps) {
    const target = open ? expiresAt : null;

    return (
        <Dialog open={open} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>🎉 Đến lượt bạn!</DialogTitle>
                    <DialogDescription>
                        Bạn có giới hạn thời gian để hoàn tất đơn hàng. Sau đó, vị trí sẽ được nhường cho người tiếp theo.
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2">
                    <div className="rounded-lg border bg-muted/40 p-3">
                        <p className="text-xs text-muted-foreground">Sản phẩm</p>
                        <p className="text-sm font-medium break-all">{skuLabel}</p>
                        <p className="mt-2 text-xs text-muted-foreground">Giá Flash</p>
                        <p className="text-lg font-bold text-red-600">
                            {Number(flashSalePrice).toLocaleString('vi-VN')}đ
                        </p>
                    </div>
                    {target && (
                        <div className="flex items-center justify-center rounded-md bg-amber-50 p-2 text-sm">
                            <span className="mr-2 text-muted-foreground">Hết hạn sau:</span>
                            <CountdownTimer target={target} onExpire={onClose} className="text-amber-700" />
                        </div>
                    )}
                </div>
                <div className="flex gap-2">
                    <Button variant="outline" className="flex-1" onClick={onClose} disabled={isConfirming}>
                        Huỷ
                    </Button>
                    <Button onClick={onConfirm} disabled={isConfirming} className="flex-1">
                        {isConfirming ? (
                            <>
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Đang xử lý...
                            </>
                        ) : (
                            'Xác nhận mua'
                        )}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
