'use client';
import { useEffect, useState } from 'react';
import { searchService } from '../services/searchService';
import type { SearchSuggestResponse } from '../types/search.types';

/**
 * Debounced + AbortController-aware suggest. Tránh fire request mỗi keystroke,
 * tránh race conditions khi user gõ nhanh hơn network.
 */
export function useSearchSuggest(query: string, debounceMs = 250) {
    const [result, setResult] = useState<{
        query: string;
        data: SearchSuggestResponse | null;
        isLoading: boolean;
    }>({ query, data: null, isLoading: false });

    if (result.query !== query) {
        setResult({ query, data: null, isLoading: false });
    }

    useEffect(() => {
        if (query.trim().length < 2) return;
        const ac = new AbortController();
        const timer = setTimeout(async () => {
            setResult({ query, data: null, isLoading: true });
            try {
                const data = await searchService.suggest(query, ac.signal);
                if (!ac.signal.aborted) setResult({ query, data, isLoading: false });
            } catch {
                // Abort hoặc network — ignore.
                if (!ac.signal.aborted) setResult({ query, data: null, isLoading: false });
            }
        }, debounceMs);

        return () => {
            clearTimeout(timer);
            ac.abort();
        };
    }, [query, debounceMs]);

    const isCurrent = query.trim().length >= 2 && result.query === query;
    return { data: isCurrent ? result.data : null, isLoading: isCurrent && result.isLoading };
}
