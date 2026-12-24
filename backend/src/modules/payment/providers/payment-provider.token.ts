/**
 * Token cho danh sách payment providers (`IPaymentProvider[]`) mà PaymentProviderRegistry inject.
 *
 * NestJS không có multi-provider: `{ provide: PAYMENT_PROVIDER, useExisting: X, multi: true }` bị bỏ qua `multi`,
 * provider khai sau cùng đè các provider trước ⇒ registry chỉ có một cổng. PaymentModule gom mọi cổng bằng
 * một factory (`useFactory` + `inject`); thêm cổng = thêm vào danh sách inject, không sửa Registry class.
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
