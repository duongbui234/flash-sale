import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';

interface StarsProps {
    value: number;
    /** When provided, renders interactive star buttons. */
    onChange?: (next: number) => void;
    size?: number;
    className?: string;
    label?: string;
}

/**
 * Editorial 5-star indicator. Filled stars use amber-glow, empty uses haze.
 * When `onChange` is provided, each star becomes a button.
 */
export function Stars({ value, onChange, size = 14, className, label }: StarsProps) {
    const isInteractive = !!onChange;
    return (
        <div
            role={isInteractive ? 'radiogroup' : 'img'}
            aria-label={label ?? `${value} / 5 sao`}
            className={cn('inline-flex items-center gap-0.5', className)}
        >
            {[1, 2, 3, 4, 5].map((i) => {
                const isFilled = i <= value;
                const inner = (
                    <Star
                        className={cn(
                            'transition-colors',
                            isFilled ? 'fill-amber-glow text-amber-glow' : 'fill-transparent text-haze',
                        )}
                        style={{ width: size, height: size }}
                        strokeWidth={1.5}
                    />
                );
                return isInteractive ? (
                    <button
                        key={i}
                        type="button"
                        onClick={() => onChange!(i)}
                        aria-label={`${i} sao`}
                        className="p-1 -m-1 cursor-pointer hover:scale-110 transition-transform"
                    >
                        {inner}
                    </button>
                ) : (
                    <span key={i}>{inner}</span>
                );
            })}
        </div>
    );
}
