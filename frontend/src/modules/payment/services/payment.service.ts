import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import type { CreatePaymentInput } from '../schemas/create-payment.schema';
import type { CreatePaymentResponse, PaymentDetail, PaymentProviderInfo } from '../types/payment.types';

// apiClient interceptor đã unwrap AxiosResponse → trả về thẳng envelope ResponseDto<T>.
// Cast về ResponseDto<T> rồi lấy `.data` để có payload thật.
async function unwrap<T>(p: Promise<unknown>): Promise<T> {
    const env = (await p) as ResponseDto<T>;
    return env.data;
}

export const paymentService = {
    create: (input: CreatePaymentInput, idempotencyKey: string): Promise<CreatePaymentResponse> =>
        unwrap<CreatePaymentResponse>(
            apiClient.post('/payments', input, {
                headers: { 'Idempotency-Key': idempotencyKey },
            }),
        ),

    get: (paymentId: string): Promise<PaymentDetail> => unwrap<PaymentDetail>(apiClient.get(`/payments/${paymentId}`)),

    // Lấy danh sách payment provider đang enabled từ BE (BE đã filter MOCK theo env)
    listProviders: (): Promise<PaymentProviderInfo[]> =>
        unwrap<PaymentProviderInfo[]>(apiClient.get('/payments/providers')),
};
