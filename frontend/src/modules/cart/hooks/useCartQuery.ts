import { useQuery } from '@tanstack/react-query';
import { cartService } from '../services/cart.service';
import type { Cart, CartValidation } from '../types/cart.types';

export const cartKeys = {
    all: ['cart'] as const,
    detail: () => [...cartKeys.all, 'detail'] as const,
    validation: () => [...cartKeys.all, 'validation'] as const,
};

export function useCartQuery() {
    return useQuery<Cart>({
        queryKey: cartKeys.detail(),
        queryFn: cartService.get,
        staleTime: 60_000,
    });
}

export function useCartValidationQuery(enabled = false) {
    return useQuery<CartValidation>({
        queryKey: cartKeys.validation(),
        queryFn: cartService.validate,
        staleTime: 0, // Validation phải luôn fresh trước khi checkout
        enabled,
    });
}
