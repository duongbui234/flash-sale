'use client';

import * as React from 'react';
import { RadioGroup as RadioGroupRoot } from '@base-ui/react/radio-group';
import { Radio } from '@base-ui/react/radio';

import { cn } from '@/lib/utils';

// Wrapper RadioGroup — value/onValueChange của base-ui là generic Value
function RadioGroup({
    className,
    value,
    onValueChange,
    children,
    ...props
}: Omit<React.ComponentPropsWithoutRef<'div'>, 'value' | 'onChange'> & {
    value?: string;
    onValueChange?: (value: string) => void;
}) {
    return (
        <RadioGroupRoot
            data-slot="radio-group"
            className={cn('flex flex-col gap-2', className)}
            value={value}
            onValueChange={(next) => onValueChange?.(String(next))}
            {...props}
        >
            {children}
        </RadioGroupRoot>
    );
}

// Wrapper RadioGroupItem — base-ui Radio.Root render <span> + hidden input
function RadioGroupItem({
    className,
    value,
    id,
    ...props
}: Omit<React.ComponentPropsWithoutRef<'span'>, 'value'> & { value: string; id?: string }) {
    return (
        <Radio.Root
            id={id}
            value={value}
            data-slot="radio-group-item"
            className={cn(
                'relative flex size-4 shrink-0 items-center justify-center rounded-full border border-input outline-none',
                'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
                'disabled:cursor-not-allowed disabled:opacity-50',
                'data-[checked]:border-primary',
                className,
            )}
            {...props}
        >
            {/* Chấm tròn bên trong khi được chọn */}
            <Radio.Indicator className="size-2 rounded-full bg-transparent data-[checked]:bg-primary" />
        </Radio.Root>
    );
}

export { RadioGroup, RadioGroupItem };
