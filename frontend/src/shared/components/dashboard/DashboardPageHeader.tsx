import { cn } from '@/lib/utils';

interface DashboardPageHeaderProps {
    eyebrow?: string;
    title: string;
    desc?: string;
    actions?: React.ReactNode;
    className?: string;
}

/**
 * Header strip used across dashboard pages — sticky top, dense
 * editorial typography, with right-side action slot.
 */
export function DashboardPageHeader({
    eyebrow,
    title,
    desc,
    actions,
    className,
}: DashboardPageHeaderProps) {
    return (
        <header
            className={cn(
                'sticky top-0 z-10 border-b border-haze bg-bone/90 backdrop-blur',
                className,
            )}
        >
            <div className="flex items-end justify-between gap-4 px-6 lg:px-10 py-6">
                <div className="min-w-0">
                    {eyebrow && <p className="eyebrow">{eyebrow}</p>}
                    <h1 className="mt-1 font-display text-2xl lg:text-3xl text-ink tracking-tight truncate">
                        {title}
                    </h1>
                    {desc && (
                        <p className="mt-1 text-sm text-ash">{desc}</p>
                    )}
                </div>
                {actions && (
                    <div className="shrink-0 flex items-center gap-2">{actions}</div>
                )}
            </div>
        </header>
    );
}

interface DashboardSectionProps {
    children: React.ReactNode;
    className?: string;
}

export function DashboardSection({ children, className }: DashboardSectionProps) {
    return <div className={cn('px-6 lg:px-10 py-6 lg:py-8', className)}>{children}</div>;
}
