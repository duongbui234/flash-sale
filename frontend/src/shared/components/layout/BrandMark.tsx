import Link from 'next/link';
import { cn } from '@/lib/utils';

interface BrandMarkProps {
    href?: string;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    invert?: boolean;
    className?: string;
}

export function BrandMark({ href = '/', size = 'md', invert = false, className }: BrandMarkProps) {
    const sizes = {
        sm: 'text-lg',
        md: 'text-2xl',
        lg: 'text-3xl',
        xl: 'text-5xl md:text-6xl',
    } as const;

    return (
        <Link
            href={href}
            aria-label="Trang chủ Lửa"
            className={cn(
                'inline-flex items-baseline gap-[0.05em] font-display font-normal tracking-tight',
                sizes[size],
                invert ? 'text-bone' : 'text-ink',
                className,
            )}
        >
            <span className="italic">L</span>
            <span>ửa</span>
            <span
                aria-hidden="true"
                className={cn(
                    'ml-[0.05em] inline-block h-[0.2em] w-[0.2em] translate-y-[-0.05em] rounded-full',
                    'bg-ember',
                )}
            />
        </Link>
    );
}
