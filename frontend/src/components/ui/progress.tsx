'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

// ============================================================================
// Progress — simple progress bar. Tham số `value` là % (0–100).
// `intent` đổi màu fill theo trạng thái (success/warning/danger) — hữu dụng
// cho stock visualization (đầy → cảnh báo → hết).
// ============================================================================

interface ProgressProps extends React.ComponentProps<'div'> {
    value: number;
    intent?: 'default' | 'success' | 'warning' | 'danger';
}

const intentClasses: Record<NonNullable<ProgressProps['intent']>, string> = {
    default: 'bg-primary',
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    danger: 'bg-red-500',
};

export function Progress({ value, intent = 'default', className, ...props }: ProgressProps) {
    const clamped = Math.max(0, Math.min(100, value));
    return (
        <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clamped}
            className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', className)}
            {...props}
        >
            <div
                className={cn('h-full transition-all duration-300', intentClasses[intent])}
                style={{ width: `${clamped}%` }}
            />
        </div>
    );
}
