import { act, cleanup, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCountdownToNextSession } from './useCountdownToNextSession';
import { useCurrentTime } from '@/shared/hooks/useCurrentTime';

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('session clock', () => {
    it('keeps the server placeholder and synchronizes immediately on the client', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 10, 16, 19, 59, 58));
        function ServerClock() {
            return <span>{useCurrentTime() ?? 'pending'}</span>;
        }
        expect(renderToString(<ServerClock />)).toContain('pending');
        const { result, unmount } = renderHook(() => useCountdownToNextSession());
        expect(result.current.label).toBe('20:00');
        expect(result.current.cells.at(-1)?.value).toBe(2);
        act(() => vi.advanceTimersByTime(1000));
        expect(result.current.cells.at(-1)?.value).toBe(1);
        unmount();
        expect(vi.getTimerCount()).toBe(0);
    });
});
