'use client';

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

// ============================================================================
// CountdownTimer — đếm ngược tới `target`. Tự dừng khi target qua, gọi onExpire.
//
// Tickless precision: setTimeout fire mỗi 1s cập nhật state, KHÔNG dùng
// requestAnimationFrame (background tab vẫn đếm OK).
// ============================================================================

interface CountdownTimerProps {
    target: Date | string;
    onExpire?: () => void;
    /** Hiển thị giây (mặc định true). False khi cần đếm ngày-giờ-phút thôi. */
    showSeconds?: boolean;
    /** ClassName cho container — caller tuỳ biến size/màu. */
    className?: string;
}

interface DurationParts {
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
    expired: boolean;
}

function diffParts(target: Date): DurationParts {
    const remaining = target.getTime() - Date.now();
    if (remaining <= 0) {
        return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
    }
    const totalSec = Math.floor(remaining / 1000);
    return {
        days: Math.floor(totalSec / 86400),
        hours: Math.floor((totalSec % 86400) / 3600),
        minutes: Math.floor((totalSec % 3600) / 60),
        seconds: totalSec % 60,
        expired: false,
    };
}

export function CountdownTimer({ target, onExpire, showSeconds = true, className }: CountdownTimerProps) {
    const targetDate = useMemo(() => (typeof target === 'string' ? new Date(target) : target), [target]);
    const [parts, setParts] = useState<DurationParts>(() => diffParts(targetDate));

    useEffect(() => {
        if (parts.expired) {
            onExpire?.();
            return;
        }
        const id = setInterval(() => {
            const next = diffParts(targetDate);
            setParts(next);
            if (next.expired) {
                onExpire?.();
                clearInterval(id);
            }
        }, 1000);
        return () => clearInterval(id);
    }, [targetDate, parts.expired, onExpire]);

    if (parts.expired) {
        return <span className={cn('text-sm text-muted-foreground', className)}>Đã kết thúc</span>;
    }

    return (
        <span className={cn('inline-flex items-center gap-1 font-mono tabular-nums', className)}>
            {parts.days > 0 && <Segment value={parts.days} unit="ngày" />}
            <Segment value={parts.hours} unit="giờ" />
            <Segment value={parts.minutes} unit="phút" />
            {showSeconds && <Segment value={parts.seconds} unit="giây" />}
        </span>
    );
}

function Segment({ value, unit }: { value: number; unit: string }) {
    return (
        <span className="inline-flex items-baseline gap-0.5">
            <span className="rounded bg-muted px-1.5 py-0.5 text-sm font-semibold tabular-nums text-foreground">
                {String(value).padStart(2, '0')}
            </span>
            <span className="text-xs text-muted-foreground">{unit}</span>
        </span>
    );
}
