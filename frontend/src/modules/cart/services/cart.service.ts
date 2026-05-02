import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type {
    Cart,
    CartValidation,
    AddCartItemInput,
    UpdateCartItemInput,
    ToggleSelectInput,
} from '../types/cart.types';

// Lưu ý: response interceptor (apiClient) đã unwrap AxiosResponse → trả về thẳng envelope
// ResponseDto<T> = { success, data, msg }. Vì vậy ở runtime, `await apiClient.get(...)`
// resolve về envelope, không phải AxiosResponse. TS types vẫn nghĩ là AxiosResponse nên
// cần cast `as unknown as ResponseDto<T>` rồi lấy `.data` để có payload.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const cartService = {
    get: (): Promise<Cart> => unwrap<Cart>(apiClient.get('/cart')),

    addItem: (input: AddCartItemInput): Promise<Cart> => unwrap<Cart>(apiClient.post('/cart/items', input)),

    updateQuantity: (input: UpdateCartItemInput): Promise<Cart> =>
        unwrap<Cart>(
            apiClient.patch(`/cart/items/${input.itemId}`, {
                quantity: input.quantity,
                expectedVersion: input.expectedVersion,
            }),
        ),

    toggleSelect: (input: ToggleSelectInput): Promise<Cart> =>
        unwrap<Cart>(
            apiClient.patch(`/cart/items/${input.itemId}/select`, {
                isSelected: input.isSelected,
                expectedVersion: input.expectedVersion,
            }),
        ),

    removeItem: (itemId: string): Promise<Cart> => unwrap<Cart>(apiClient.delete(`/cart/items/${itemId}`)),

    validate: (): Promise<CartValidation> => unwrap<CartValidation>(apiClient.get('/cart/validation')),
};
