import { useMutation } from '@tanstack/react-query';
import { checkoutService } from '../services/checkout.service';
import type { CheckoutInput } from '../schemas/shipping-address.schema';

interface CheckoutMutationVars {
    input: CheckoutInput;
    idempotencyKey: string;
}

export function useCheckoutMutation() {
    return useMutation({
        mutationFn: ({ input, idempotencyKey }: CheckoutMutationVars) => checkoutService.submit(input, idempotencyKey),
        retry: 1, // Cho phép 1 retry network với cùng Idempotency-Key
        retryDelay: 1000,
    });
}
