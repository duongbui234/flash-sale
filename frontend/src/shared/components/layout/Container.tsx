import { cn } from '@/lib/utils';
import type { HTMLAttributes } from 'react';

interface ContainerProps extends HTMLAttributes<HTMLDivElement> {
    size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
    as?: 'div' | 'section' | 'main' | 'article' | 'header' | 'footer';
}

const sizes = {
    sm: 'max-w-3xl',
    md: 'max-w-5xl',
    lg: 'max-w-6xl',
    xl: 'max-w-[1320px]',
    full: 'max-w-none',
} as const;

export function Container({
    size = 'lg',
    as: Tag = 'div',
    className,
    children,
    ...rest
}: ContainerProps) {
    return (
        <Tag
            className={cn('mx-auto w-full px-5 md:px-8 lg:px-12', sizes[size], className)}
            {...rest}
        >
            {children}
        </Tag>
    );
}
