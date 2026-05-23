'use client';

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * CountdownTimer — đếm ngược tới `target`. Editorial chassis: big tabular
 * numerals with optional inline label.
 */

interface CountdownTimerProps {
    target: Date | string;
    onExpire?: () => void;
    showSeconds?: boolean;
    className?: string;
    /** 'compact' (inline chip) | 'block' (large hero) */
    variant?: 'compact' | 'block';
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
    if (remaining <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
    const totalSec = Math.floor(remaining / 1000);
    return {
        days: Math.floor(totalSec / 86400),
        hours: Math.floor((totalSec % 86400) / 3600),
        minutes: Math.floor((totalSec % 3600) / 60),
        seconds: totalSec % 60,
        expired: false,
    };
}

export function CountdownTimer({
    target,
    onExpire,
    showSeconds = true,
    className,
    variant = 'compact',
}: CountdownTimerProps) {
    const targetDate = useMemo(
        () => (typeof target === 'string' ? new Date(target) : target),
        [target],
    );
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
        return <span className={cn('text-sm text-ash italic', className)}>Đã kết thúc</span>;
    }

    if (variant === 'block') {
        const cells = [
            { v: parts.days, label: 'Ngày', show: parts.days > 0 },
            { v: parts.hours, label: 'Giờ', show: true },
            { v: parts.minutes, label: 'Phút', show: true },
            { v: parts.seconds, label: 'Giây', show: showSeconds },
        ].filter((c) => c.show);
        return (
            <div className={cn('inline-flex items-stretch gap-3 md:gap-4', className)}>
                {cells.map((c, i) => (
                    <div key={i} className="text-center">
                        <div className="font-mono tabular text-4xl md:text-6xl leading-none">
                            {String(c.v).padStart(2, '0')}
                        </div>
                        <div className="mt-2 text-[10px] uppercase tracking-[0.18em] opacity-70">
                            {c.label}
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    return (
        <span className={cn('inline-flex items-center gap-1.5 font-mono tabular', className)}>
            {parts.days > 0 && <Segment value={parts.days} unit="ngày" />}
            <Segment value={parts.hours} unit="giờ" />
            <Segment value={parts.minutes} unit="phút" />
            {showSeconds && <Segment value={parts.seconds} unit="giây" />}
        </span>
    );
}

function Segment({ value, unit }: { value: number; unit: string }) {
    return (
        <span className="inline-flex items-baseline gap-1">
            <span className="border border-current/20 bg-current/[0.04] px-1.5 py-0.5 text-sm font-semibold tabular">
                {String(value).padStart(2, '0')}
            </span>
            <span className="text-xs opacity-70">{unit}</span>
        </span>
    );
}
