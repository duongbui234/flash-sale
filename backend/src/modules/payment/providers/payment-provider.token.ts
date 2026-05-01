/**
 * NestJS multi-injection token cho payment providers.
 *
 * Pattern: providers tự register với { provide: PAYMENT_PROVIDER, useExisting: VNPayProvider, multi: true }.
 * PaymentProviderRegistry inject `IPaymentProvider[]` — auto pickup mọi provider đã register.
 *
 * Lợi ích vs Factory: thêm provider không sửa Registry class (Open/Closed principle).
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
