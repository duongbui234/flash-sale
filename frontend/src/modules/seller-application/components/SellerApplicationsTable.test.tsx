import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SellerApplicationsTable from './SellerApplicationsTable';

const { getPending } = vi.hoisted(() => ({ getPending: vi.fn() }));
vi.mock('../services/seller-application.service', () => ({ sellerApplicationApi: { getPending } }));
vi.mock('@/components/data-table', () => ({
    DataTableColumnHeader: () => null,
    DataTable: ({ data, isLoading }: { data: { shopName: string }[]; isLoading: boolean }) =>
        <div>{isLoading ? 'Loading applications' : data.map((item) => item.shopName).join(',') || 'Empty applications'}</div>,
}));

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.resetAllMocks();
});

describe('SellerApplicationsTable loading', () => {
    it('shows initial loading until pending applications arrive', async () => {
        let resolve!: (value: { data: { applications: { shopName: string }[] } }) => void;
        getPending.mockImplementation(() => new Promise((done) => { resolve = done; }));
        render(<SellerApplicationsTable />);
        expect(screen.getByText('Loading applications')).toBeInTheDocument();
        await act(async () => resolve({ data: { applications: [{ shopName: 'Test shop' }] } }));
        expect(screen.getByText('Test shop')).toBeInTheDocument();
        expect(getPending).toHaveBeenCalledOnce();
    });

    it('finishes loading when the pending request fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        getPending.mockRejectedValue(new Error('Test request failed'));
        await act(async () => { render(<SellerApplicationsTable />); });
        expect(screen.getByText('Empty applications')).toBeInTheDocument();
    });
});
