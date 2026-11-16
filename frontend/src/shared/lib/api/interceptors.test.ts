import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface RequestConfig {
    url: string;
    method?: string;
    headers: Record<string, string>;
    _retry?: boolean;
}

const { apiClient, rawClient, authState } = vi.hoisted(() => {
    const apiClient = Object.assign(vi.fn<(config: RequestConfig) => Promise<unknown>>(), {
        interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
    });
    const rawClient = { post: vi.fn() };
    const authState = { accessToken: 'existing-token', setAuth: vi.fn(), clearAuth: vi.fn() };
    return { apiClient, rawClient, authState };
});

vi.mock('./client', () => ({ apiClient, rawClient }));
vi.mock('@/modules/auth/stores/auth.store', () => ({ useAuthStore: { getState: () => authState } }));
import './interceptors';

const onRequest = apiClient.interceptors.request.use.mock.calls[0][0] as (config: RequestConfig) => RequestConfig;
const onResponse = apiClient.interceptors.response.use.mock.calls[0][0] as (response: { data: unknown }) => unknown;
const onResponseError = apiClient.interceptors.response.use.mock.calls[0][1] as (error: unknown) => Promise<unknown>;

beforeEach(() => {
    vi.clearAllMocks();
    authState.accessToken = 'existing-token';
    document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/';
});
afterEach(() => {
    document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/';
});

const request = (url = '/orders'): RequestConfig => ({ url, headers: {} });

describe('API interceptors', () => {
    it.each(['post', 'put', 'patch', 'delete', 'POST'])('adds bearer and CSRF for %s requests', (method) => {
        document.cookie = 'XSRF-TOKEN=csrf-value; Path=/';
        const config = onRequest({ ...request(), method });
        expect(config.headers).toEqual({ Authorization: 'Bearer existing-token', 'X-XSRF-TOKEN': 'csrf-value' });
    });

    it('does not add CSRF to reads or invent missing bearer/CSRF values', () => {
        document.cookie = 'XSRF-TOKEN=csrf-value; Path=/';
        expect(onRequest(request()).headers).toEqual({ Authorization: 'Bearer existing-token' });
        authState.accessToken = '';
        document.cookie = 'XSRF-TOKEN=; Max-Age=0; Path=/';
        expect(onRequest({ ...request(), method: 'post' }).headers).toEqual({});
    });

    it('unwraps one response envelope and preserves non-401 errors', async () => {
        const envelope = { success: true, data: { orderId: 'order-1' } };
        expect(onResponse({ data: envelope })).toBe(envelope);
        const error = { config: request(), response: { status: 403 } };
        await expect(onResponseError(error)).rejects.toBe(error);
        expect(rawClient.post).not.toHaveBeenCalled();
    });

    it('refreshes concurrent 401 responses once, updates auth and retries every request', async () => {
        let resolveRefresh!: (value: { data: { data: { accessToken: string; permissions: string[] } } }) => void;
        rawClient.post.mockReturnValue(new Promise((resolve) => { resolveRefresh = resolve; }));
        apiClient.mockImplementation(async (config) => ({ retried: config.url }));
        const requests = [request('/orders'), request('/cart'), request('/profile')];
        const pending = requests.map((config) => onResponseError({ config, response: { status: 401 } }));
        expect(rawClient.post).toHaveBeenCalledExactlyOnceWith('/auth/refresh');
        expect(apiClient).not.toHaveBeenCalled();
        const accessToken = `header.${btoa(JSON.stringify({ sub: 'user-1', role: 'USER' }))}.signature`;
        resolveRefresh({ data: { data: { accessToken, permissions: ['order:read'] } } });
        await expect(Promise.all(pending)).resolves.toEqual(requests.map((config) => ({ retried: config.url })));
        expect(authState.setAuth).toHaveBeenCalledExactlyOnceWith(
            { id: 'user-1', role: 'USER', permissions: ['order:read'] }, accessToken,
        );
        expect(apiClient).toHaveBeenCalledTimes(3);
        for (const config of requests) {
            expect(config.headers.Authorization).toBe(`Bearer ${accessToken}`);
            expect(apiClient).toHaveBeenCalledWith(config);
        }
        expect(authState.clearAuth).not.toHaveBeenCalled();
    });

    it('rejects an already retried 401 without a second refresh', async () => {
        const error = { config: { ...request(), _retry: true }, response: { status: 401 } };
        await expect(onResponseError(error)).rejects.toBe(error);
        expect(rawClient.post).not.toHaveBeenCalled();
    });
});
