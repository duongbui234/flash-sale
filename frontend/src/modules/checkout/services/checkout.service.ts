import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type { CheckoutInput } from '../schemas/shipping-address.schema';

export interface CheckoutOrder {
    id: string;
    orderNumber: string;
    groupId: string;
    shopId: string;
    shopName: string;
    subTotal: string;
    shippingFee: string;
    totalPrice: string;
    currencyCode: string;
}

export interface CheckoutResponse {
    groupId: string;
    orders: CheckoutOrder[];
    totalAmount: string;
}

// apiClient interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
// Cast về ResponseDto<T> rồi lấy `.data` để có payload thật.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const checkoutService = {
    submit: (input: CheckoutInput, idempotencyKey: string): Promise<CheckoutResponse> =>
        unwrap<CheckoutResponse>(
            apiClient.post('/checkout', input, {
                headers: { 'Idempotency-Key': idempotencyKey },
            }),
        ),
};
