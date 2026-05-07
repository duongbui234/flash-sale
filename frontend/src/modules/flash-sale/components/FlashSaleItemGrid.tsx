'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import type { FlashSaleItem } from '../types/flash-sale.types';
import { cn } from '@/lib/utils';

// ============================================================================
// FlashSaleItemGrid — grid sản phẩm tham gia flash, có progress bar stock +
// nút "Mua ngay". Stock đọc từ realtimeStock prop (WS update) trước khi
// fallback item.remainingStock từ query data.
// ============================================================================

interface FlashSaleItemGridProps {
    items: FlashSaleItem[];
    realtimeStocks: Record<string, number>;
    onBuy: (skuId: string) => void;
    isLive: boolean;
    isPurchasing?: boolean;
    canJoin?: boolean;
}

export function FlashSaleItemGrid({
    items,
    realtimeStocks,
    onBuy,
    isLive,
    isPurchasing,
    canJoin = true,
}: FlashSaleItemGridProps) {
    return (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => {
                const remaining = realtimeStocks[item.skuId] ?? item.remainingStock ?? item.allocatedStock - item.soldCount;
                const sold = item.allocatedStock - remaining;
                const pct = item.allocatedStock > 0 ? (sold / item.allocatedStock) * 100 : 0;
                const intent = pct >= 90 ? 'danger' : pct >= 60 ? 'warning' : 'success';
                const outOfStock = remaining <= 0;

                return (
                    <Card key={item.id} className={cn(outOfStock && 'opacity-60')}>
                        <CardContent className="space-y-3 p-4">
                            <div>
                                <p className="text-xs text-muted-foreground">SKU</p>
                                <p className="font-mono text-xs break-all">{item.skuId}</p>
                            </div>
                            <div>
                                <p className="text-xs text-muted-foreground">Giá Flash</p>
                                <p className="text-lg font-bold text-red-600">
                                    {Number(item.flashSalePrice).toLocaleString('vi-VN')}đ
                                </p>
                            </div>
                            <div className="space-y-1">
                                <Progress value={pct} intent={intent} />
                                <p className="text-xs text-muted-foreground">
                                    Đã bán {sold}/{item.allocatedStock}
                                    {outOfStock && <span className="ml-2 font-semibold text-red-600">— Hết hàng</span>}
                                </p>
                            </div>
                            <Button
                                onClick={() => onBuy(item.skuId)}
                                disabled={!isLive || outOfStock || isPurchasing || !canJoin}
                                className="w-full"
                                title={!canJoin ? 'Tài khoản hiện tại không thể mua flash sale' : undefined}
                            >
                                {!canJoin
                                    ? 'Không khả dụng'
                                    : !isLive
                                      ? 'Chưa bắt đầu'
                                      : outOfStock
                                        ? 'Hết hàng'
                                        : 'Mua ngay'}
                            </Button>
                        </CardContent>
                    </Card>
                );
            })}
        </div>
    );
}
