import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFlashSaleSubscription } from './useFlashSaleEvents';

const { socket } = vi.hoisted(() => ({
    socket: { connected: true, emit: vi.fn(), on: vi.fn(), off: vi.fn() },
}));
vi.mock('../context/SocketProvider', () => ({ useFlashSaleSocket: () => ({ socket }) }));

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('useFlashSaleSubscription', () => {
    it('uses the latest committed handler without dropping listeners, reconnects and cleans up', () => {
        const oldHandler = vi.fn();
        const newHandler = vi.fn();
        const { rerender, unmount } = renderHook(
            ({ handler }) => useFlashSaleSubscription('campaign-1', { onCampaignEnded: handler }),
            { initialProps: { handler: oldHandler } },
        );
        expect(socket.emit).toHaveBeenCalledWith('subscribe_campaign', { campaignId: 'campaign-1' });
        const listener = socket.on.mock.calls.find(([event]) => event === 'campaign_ended')![1];
        const reconnect = socket.on.mock.calls.find(([event]) => event === 'connect')![1];
        const calls = socket.on.mock.calls.length;
        rerender({ handler: newHandler });
        const payload = { campaignId: 'campaign-1', endedAt: '2026-11-16T12:00:00Z' };
        act(() => listener(payload));
        expect(newHandler).toHaveBeenCalledWith(payload);
        expect(oldHandler).not.toHaveBeenCalled();
        expect(socket.on).toHaveBeenCalledTimes(calls);
        act(() => reconnect());
        expect(socket.emit).toHaveBeenCalledTimes(2);
        unmount();
        expect(socket.off).toHaveBeenCalledTimes(calls);
        expect(socket.off).toHaveBeenCalledWith('campaign_ended', listener);
        expect(socket.emit).toHaveBeenLastCalledWith('unsubscribe_campaign', { campaignId: 'campaign-1' });
    });
});
