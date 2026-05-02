import { useMutation } from '@tanstack/react-query';
import { paymentService } from '../services/payment.service';
import type { CreatePaymentInput } from '../schemas/create-payment.schema';

interface CreatePaymentVars {
    input: CreatePaymentInput;
    idempotencyKey: string;
}

export function useCreatePaymentMutation() {
    return useMutation({
        mutationFn: ({ input, idempotencyKey }: CreatePaymentVars) => paymentService.create(input, idempotencyKey),
        retry: 1, // Cho phép 1 retry network với cùng Idempotency-Key
        retryDelay: 1000,
    });
}
