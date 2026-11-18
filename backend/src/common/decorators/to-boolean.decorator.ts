import { Transform } from 'class-transformer';

/**
 * Chuyển query string sang boolean một cách tường minh.
 *
 * Không dùng `@Type(() => Boolean)`: class-transformer gọi `Boolean(value)`, nên
 * `?flag=false` và `?flag=0` đều thành `true` (chuỗi không rỗng nào cũng truthy).
 * Giá trị không nhận ra được giữ nguyên để `@IsBoolean()` báo lỗi 400.
 */
export function ToBoolean(): PropertyDecorator {
    return Transform(({ value }: { value: unknown }) => {
        if (typeof value === 'boolean') return value;
        if (typeof value === 'string') {
            const v = value.trim().toLowerCase();
            if (v === 'true' || v === '1') return true;
            if (v === 'false' || v === '0') return false;
        }
        return value;
    });
}
