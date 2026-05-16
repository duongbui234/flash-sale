'use client';
import { useEffect, useRef, useState } from 'react';
import { searchService } from '../services/searchService';
import type { SearchSuggestResponse } from '../types/search.types';

/**
 * Debounced + AbortController-aware suggest. Tránh fire request mỗi keystroke,
 * tránh race conditions khi user gõ nhanh hơn network.
 */
export function useSearchSuggest(query: string, debounceMs = 250) {
    const [data, setData] = useState<SearchSuggestResponse | null>(null);
    const [isLoading, setLoading] = useState(false);
    const abortRef = useRef<AbortController | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        if (query.trim().length < 2) {
            setData(null);
            setLoading(false);
            return;
        }
        if (timerRef.current) clearTimeout(timerRef.current);
        if (abortRef.current) abortRef.current.abort();

        timerRef.current = setTimeout(async () => {
            const ac = new AbortController();
            abortRef.current = ac;
            setLoading(true);
            try {
                const res = await searchService.suggest(query, ac.signal);
                if (!ac.signal.aborted) setData(res);
            } catch {
                // Abort hoặc network — ignore.
            } finally {
                if (!ac.signal.aborted) setLoading(false);
            }
        }, debounceMs);

        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
            if (abortRef.current) abortRef.current.abort();
        };
    }, [query, debounceMs]);

    return { data, isLoading };
}
