import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CountdownTimer } from './CountdownTimer';

afterEach(() => {
    vi.useRealTimers();
});

describe('CountdownTimer', () => {
    it('shows "Đã kết thúc" for a past target date', () => {
        const past = new Date(Date.now() - 10_000).toISOString();
        render(<CountdownTimer target={past} />);
        expect(screen.getByText('Đã kết thúc')).toBeInTheDocument();
    });

    it('shows countdown segments for a future target', () => {
        const future = new Date(Date.now() + 3_600_000).toISOString(); // 1 hour ahead
        render(<CountdownTimer target={future} />);
        // Should render "giờ" label somewhere
        expect(screen.getByText('giờ')).toBeInTheDocument();
    });

    it('accepts a Date object for target', () => {
        const past = new Date(Date.now() - 5_000);
        render(<CountdownTimer target={past} />);
        expect(screen.getByText('Đã kết thúc')).toBeInTheDocument();
    });

    it('renders in block variant without throwing', () => {
        const future = new Date(Date.now() + 86_400_000).toISOString(); // 1 day ahead
        expect(() => render(<CountdownTimer target={future} variant="block" />)).not.toThrow();
    });

    it('hides seconds when showSeconds=false', () => {
        const future = new Date(Date.now() + 3_600_000).toISOString();
        render(<CountdownTimer target={future} showSeconds={false} />);
        expect(screen.queryByText('giây')).toBeNull();
    });

    it('calls onExpire callback for an already-expired target', () => {
        vi.useFakeTimers();
        const onExpire = vi.fn();
        const past = new Date(Date.now() - 1_000).toISOString();
        render(<CountdownTimer target={past} onExpire={onExpire} />);
        // The useEffect fires after mount — advance timers to flush effects
        vi.runAllTimers();
        expect(onExpire).toHaveBeenCalledOnce();
    });
});
