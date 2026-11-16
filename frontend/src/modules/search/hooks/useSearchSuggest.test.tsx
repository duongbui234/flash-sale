import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchService } from '../services/searchService';
import { useSearchSuggest } from './useSearchSuggest';

vi.mock('../services/searchService', () => ({ searchService: { suggest: vi.fn() } }));

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    vi.useRealTimers();
});

describe('useSearchSuggest', () => {
    it('debounces, cancels obsolete work, and never revives suggestions after clearing', async () => {
        vi.useFakeTimers();
        const response = { products: [], suggestions: ['old'] };
        vi.mocked(searchService.suggest).mockResolvedValue(response);
        const { result, rerender, unmount } = renderHook(
            ({ query }) => useSearchSuggest(query, 250), { initialProps: { query: 'old' } },
        );
        expect(searchService.suggest).not.toHaveBeenCalled();
        await act(async () => vi.advanceTimersByTimeAsync(250));
        expect(result.current.data).toEqual(response);
        const oldSignal = vi.mocked(searchService.suggest).mock.calls[0][1];
        rerender({ query: '' });
        expect(oldSignal?.aborted).toBe(true);
        expect(result.current).toEqual({ data: null, isLoading: false });
        rerender({ query: 'old' });
        expect(result.current.data).toBeNull();
        unmount();
        await act(async () => vi.advanceTimersByTimeAsync(250));
        expect(searchService.suggest).toHaveBeenCalledTimes(1);
    });

    it('does not publish an aborted response while the next query is pending', async () => {
        vi.useFakeTimers();
        let resolveOld!: (value: { products: []; suggestions: string[] }) => void;
        vi.mocked(searchService.suggest).mockImplementationOnce(() => new Promise((resolve) => {
            resolveOld = resolve;
        })).mockResolvedValue({ products: [], suggestions: ['new'] });
        const { result, rerender } = renderHook(
            ({ query }) => useSearchSuggest(query, 250), { initialProps: { query: 'old' } },
        );
        await act(async () => vi.advanceTimersByTimeAsync(250));
        expect(result.current.isLoading).toBe(true);
        rerender({ query: 'new' });
        await act(async () => resolveOld({ products: [], suggestions: ['old'] }));
        expect(result.current.data).toBeNull();
        await act(async () => vi.advanceTimersByTimeAsync(250));
        expect(result.current).toEqual({ data: { products: [], suggestions: ['new'] }, isLoading: false });
    });
});
