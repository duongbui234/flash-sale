// Hằng số dùng chéo nhiều file — đặt ở file "lá" để tránh circular import.
// provider/processor/module đều chỉ cần string, không cần kéo theo class.
export const MOCK_CONFIRM_QUEUE = 'mock-payment-confirm';
