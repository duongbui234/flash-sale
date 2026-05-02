import { z } from 'zod';

export const CreatePaymentSchema = z.object({
    groupId: z.string().uuid('groupId phải là UUID'),
    provider: z.enum(['VNPAY', 'MOMO', 'MOCK']),
    returnUrl: z.string().url('returnUrl phải là URL hợp lệ'),
    locale: z.enum(['vn', 'en']).optional(),
});

export type CreatePaymentInput = z.infer<typeof CreatePaymentSchema>;
