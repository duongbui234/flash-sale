import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProductDetailPage from './page';

const { query, addToCart } = vi.hoisted(() => ({ query: vi.fn(), addToCart: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'product-1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/modules/product', () => ({
    useProductDetailQuery: query,
    VariantSelector: () => null,
}));
vi.mock('@/modules/cart', () => ({ useAddCartItemMutation: () => ({ mutateAsync: addToCart, isPending: false }) }));
vi.mock('@/modules/review', () => ({ RatingSummary: () => null, ReviewList: () => null }));

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

const sku = { id: 'sku-active', status: 1, price: 10000, inventory: { totalStock: 3 } };
const product = { id: 'product-1', name: 'Test product', attributes: [], skus: [sku] };

describe('ProductDetailPage selection', () => {
    it('uses the active default SKU and refreshes its stock with query data', () => {
        query.mockReturnValue({ data: product, isPending: false });
        const { rerender } = render(<ProductDetailPage />);
        expect(screen.getByText('Còn 3 món')).toBeInTheDocument();
        fireEvent.click(screen.getAllByRole('button', { name: 'Vào giỏ hàng' })[0]);
        expect(addToCart).toHaveBeenCalledWith({ skuId: 'sku-active', quantity: 1 });
        query.mockReturnValue({ data: { ...product, skus: [{ ...sku, inventory: { totalStock: 0 } }] }, isPending: false });
        rerender(<ProductDetailPage />);
        expect(screen.getByText('Còn 0 món')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'Vào giỏ hàng' })[0]).toBeDisabled();
    });
});
