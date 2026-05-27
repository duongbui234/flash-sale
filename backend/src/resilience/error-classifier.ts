// backend/src/resilience/error-classifier.ts

export function isRetryable(err: unknown): boolean {
    if (!err) return false;
    if (isCircuitBreakerOpenError(err)) return false;
    if (isClientError(err)) return false;
    if (isNetworkError(err)) return true;
    if (isServerError(err)) return true;
    if (isTimeoutError(err)) return true;
    if (isESClusterBlock(err)) return true;
    return false;
}

function isCircuitBreakerOpenError(err: unknown): boolean {
    return err instanceof Error && err.message?.includes('Breaker is open');
}

function isClientError(err: unknown): boolean {
    const status =
        (err as { response?: { status?: number }; status?: number } | undefined)?.response?.status ??
        (err as { status?: number } | undefined)?.status;
    return typeof status === 'number' && status >= 400 && status < 500;
}

function isServerError(err: unknown): boolean {
    const status =
        (err as { response?: { status?: number }; status?: number } | undefined)?.response?.status ??
        (err as { status?: number } | undefined)?.status;
    return typeof status === 'number' && status >= 500 && status < 600;
}

function isNetworkError(err: unknown): boolean {
    const code = (err as { code?: string } | undefined)?.code;
    return code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'ECONNREFUSED';
}

function isTimeoutError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    return err.name === 'TimeoutError' || err.message?.toLowerCase().includes('timeout');
}

function isESClusterBlock(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    return err.message?.includes('cluster_block_exception') ?? false;
}
