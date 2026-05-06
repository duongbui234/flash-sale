'use client';

import { Loader2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';

// ============================================================================
// QueueWaitingScreen — hiển thị khi user đang trong queue, chờ tới lượt.
// position + estimatedWaitSeconds + WS update.
// ============================================================================

interface QueueWaitingScreenProps {
    position: number;
    estimatedWaitSeconds: number;
    totalInQueue: number | null;
}

export function QueueWaitingScreen({ position, estimatedWaitSeconds, totalInQueue }: QueueWaitingScreenProps) {
    const minutes = Math.floor(estimatedWaitSeconds / 60);
    const seconds = estimatedWaitSeconds % 60;
    const progressPct =
        totalInQueue && totalInQueue > 0
            ? Math.max(0, Math.min(100, ((totalInQueue - position) / totalInQueue) * 100))
            : 0;

    return (
        <Card className="mx-auto max-w-md">
            <CardContent className="space-y-4 p-6 text-center">
                <Loader2 className="mx-auto h-12 w-12 animate-spin text-primary" />
                <div>
                    <p className="text-sm text-muted-foreground">Vị trí của bạn</p>
                    <p className="text-3xl font-bold tabular-nums">#{position}</p>
                </div>
                {totalInQueue !== null && (
                    <div className="space-y-1">
                        <Progress value={progressPct} intent="warning" />
                        <p className="text-xs text-muted-foreground">
                            Còn {totalInQueue} người trong hàng chờ
                        </p>
                    </div>
                )}
                <p className="text-sm text-muted-foreground">
                    Thời gian dự kiến: <span className="font-medium text-foreground">{minutes}m {seconds}s</span>
                </p>
                <p className="text-xs text-muted-foreground">
                    Bạn sẽ tự động được chuyển sang trang thanh toán khi tới lượt. Vui lòng giữ tab mở.
                </p>
            </CardContent>
        </Card>
    );
}
