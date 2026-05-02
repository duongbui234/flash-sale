import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import axios from 'axios';
import { cartService } from '../services/cart.service';
import { cartKeys } from './useCartQuery';
import type { Cart, AddCartItemInput, UpdateCartItemInput, ToggleSelectInput } from '../types/cart.types';

function isVersionConflict(err: unknown): boolean {
    if (!axios.isAxiosError(err)) return false;
    return err.response?.status === 409;
}

function showCartError(err: unknown, fallback = 'Có lỗi xảy ra với giỏ hàng') {
    if (isVersionConflict(err)) {
        toast.error('Giỏ hàng đã thay đổi từ tab khác. Em đang đồng bộ lại...');
        return;
    }
    if (axios.isAxiosError(err)) {
        const msg = (err.response?.data as { msg?: string })?.msg;
        toast.error(msg || fallback);
        return;
    }
    toast.error(fallback);
}

export function useAddCartItemMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (input: AddCartItemInput) => cartService.addItem(input),
        onSuccess: (cart) => {
            qc.setQueryData<Cart>(cartKeys.detail(), cart);
            toast.success('Đã thêm vào giỏ hàng');
        },
        onError: (err) => showCartError(err, 'Không thể thêm vào giỏ hàng'),
    });
}

export function useUpdateQuantityMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (input: UpdateCartItemInput) => cartService.updateQuantity(input),
        onMutate: async (input) => {
            await qc.cancelQueries({ queryKey: cartKeys.detail() });
            const prev = qc.getQueryData<Cart>(cartKeys.detail());
            if (prev) {
                const optimistic: Cart = {
                    ...prev,
                    shops: prev.shops.map((shop) => ({
                        ...shop,
                        items: shop.items.map((item) =>
                            item.id === input.itemId ? { ...item, quantity: input.quantity } : item,
                        ),
                    })),
                };
                qc.setQueryData(cartKeys.detail(), optimistic);
            }
            return { prev };
        },
        onError: (err, _vars, ctx) => {
            qc.setQueryData(cartKeys.detail(), ctx?.prev);
            showCartError(err, 'Không thể cập nhật số lượng');
        },
        onSettled: () => qc.invalidateQueries({ queryKey: cartKeys.detail() }),
    });
}

export function useToggleSelectMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (input: ToggleSelectInput) => cartService.toggleSelect(input),
        onMutate: async (input) => {
            await qc.cancelQueries({ queryKey: cartKeys.detail() });
            const prev = qc.getQueryData<Cart>(cartKeys.detail());
            if (prev) {
                const optimistic: Cart = {
                    ...prev,
                    shops: prev.shops.map((shop) => ({
                        ...shop,
                        items: shop.items.map((item) =>
                            item.id === input.itemId ? { ...item, isSelected: input.isSelected } : item,
                        ),
                    })),
                };
                qc.setQueryData(cartKeys.detail(), optimistic);
            }
            return { prev };
        },
        onError: (err, _vars, ctx) => {
            qc.setQueryData(cartKeys.detail(), ctx?.prev);
            showCartError(err, 'Không thể thay đổi lựa chọn');
        },
        onSettled: () => qc.invalidateQueries({ queryKey: cartKeys.detail() }),
    });
}

export function useRemoveCartItemMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (itemId: string) => cartService.removeItem(itemId),
        onMutate: async (itemId) => {
            await qc.cancelQueries({ queryKey: cartKeys.detail() });
            const prev = qc.getQueryData<Cart>(cartKeys.detail());
            if (prev) {
                const optimistic: Cart = {
                    ...prev,
                    shops: prev.shops
                        .map((shop) => ({ ...shop, items: shop.items.filter((i) => i.id !== itemId) }))
                        .filter((shop) => shop.items.length > 0),
                };
                qc.setQueryData(cartKeys.detail(), optimistic);
            }
            return { prev };
        },
        onSuccess: () => toast.success('Đã xoá sản phẩm khỏi giỏ'),
        onError: (err, _vars, ctx) => {
            qc.setQueryData(cartKeys.detail(), ctx?.prev);
            showCartError(err, 'Không thể xoá sản phẩm');
        },
        onSettled: () => qc.invalidateQueries({ queryKey: cartKeys.detail() }),
    });
}
