/**
 * Đánh dấu lỗi đã được ghi log để không ghi lại lần hai.
 *
 * Lỗi trong handler đi ngược qua LoggingInterceptor (ghi "HTTP Server Error") rồi mới
 * tới HttpExceptionFilter. Filter chỉ ghi lỗi mà interceptor chưa thấy, ví dụ lỗi ném
 * từ middleware hoặc guard (chạy trước interceptor).
 *
 * WeakSet: không giữ lỗi sống lâu hơn request; giá trị nguyên thủy (throw 'x') không
 * đánh dấu được nên filter vẫn ghi chúng.
 */
const logged = new WeakSet<object>();

export function markErrorLogged(err: unknown): void {
    if (typeof err === 'object' && err !== null) logged.add(err);
}

export function isErrorLogged(err: unknown): boolean {
    return typeof err === 'object' && err !== null && logged.has(err);
}
