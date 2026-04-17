import { QueryClient } from '@tanstack/react-query';
import axios from 'axios';

function shouldRetry(failureCount: number, error: unknown): boolean {
    if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
            return false;
        }
    }
    return failureCount < 2;
}

export function createQueryClient(): QueryClient {
    return new QueryClient({
        defaultOptions: {
            queries: {
                staleTime: 60_000,
                gcTime: 5 * 60_000,
                refetchOnWindowFocus: false,
                retry: shouldRetry,
            },
            mutations: {
                retry: 0,
            },
        },
    });
}
