import { PII_FIELD_NAMES } from './pii.constants';

/**
 * Mask a single PII value with format-aware redaction:
 *   - email:   foo@bar.com → fo***@bar.com
 *   - phone:   0912345678  → 09****5678
 *   - generic: ********    (8 stars)
 *
 * Defensive: if value is non-stringifiable object, returns generic mask
 * instead of leaking `[object Object]`.
 */
export function maskValue(key: string, value: unknown): string {
    if (value == null) return '';
    let str: string;
    if (typeof value === 'string') {
        str = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
        str = String(value);
    } else {
        // Object/array — generic mask (don't leak [object Object])
        return '********';
    }

    if (/email/i.test(key) && str.includes('@')) {
        const [local, domain] = str.split('@');
        const head = local.length > 2 ? local.substring(0, 2) : local;
        return `${head}***@${domain}`;
    }
    if (/phone|cmnd|cccd|idnumber/i.test(key) && str.length >= 4) {
        return `${str.substring(0, 2)}****${str.substring(str.length - 4)}`;
    }
    return '********';
}

// Email nằm lẫn trong chuỗi tự do (message dựng bằng template string, Error.message):
// giữ 2 ký tự đầu của phần local và nguyên domain, giống maskValue.
const EMAIL_IN_TEXT = /([A-Za-z0-9._%+-]{1,2})[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

/** Che mọi địa chỉ email xuất hiện trong một chuỗi tự do. */
export function maskEmailsInText(text: string): string {
    return text.replace(EMAIL_IN_TEXT, '$1***@$2');
}

export const CIRCULAR_PLACEHOLDER = '[Circular]';

/**
 * Recursively walk object/array. Mask values whose keys match denyList, and
 * mask email addresses found inside any string value.
 * Returns NEW object — does not mutate input. Never throws:
 *   - Symbol keys are kept (winston stores the level under Symbol.for('level')).
 *   - Circular references become '[Circular]' instead of overflowing the stack;
 *     an object shared by two branches (no cycle) is masked in both.
 *   - Error objects keep name/message/stack (non-enumerable, so Object.entries
 *     would turn them into {}) plus their own enumerable fields such as `code`.
 */
export function maskPiiDeep<T>(input: T, denyList: ReadonlySet<string> = PII_FIELD_NAMES): T {
    return maskNode(input, denyList, new WeakSet<object>()) as T;
}

function maskNode(input: unknown, denyList: ReadonlySet<string>, seen: WeakSet<object>): unknown {
    if (typeof input === 'string') return maskEmailsInText(input);
    if (input === null || typeof input !== 'object') return input;
    // Date không có khóa riêng: duyệt khóa sẽ thành {}; để nguyên cho format json() in ISO.
    if (input instanceof Date) return input;
    // `seen` chỉ chứa tổ tiên trên đường duyệt hiện tại: object dùng chung ở hai nhánh
    // (không tạo vòng) vẫn được che đầy đủ ở cả hai nơi.
    if (seen.has(input)) return CIRCULAR_PLACEHOLDER;
    seen.add(input);
    try {
        return maskObject(input, denyList, seen);
    } finally {
        seen.delete(input);
    }
}

function maskObject(input: object, denyList: ReadonlySet<string>, seen: WeakSet<object>): unknown {
    if (Array.isArray(input)) return input.map((v: unknown) => maskNode(v, denyList, seen));

    const out: Record<string | symbol, unknown> = {};
    if (input instanceof Error) {
        out.name = input.name;
        out.message = maskEmailsInText(input.message);
        if (input.stack) out.stack = maskEmailsInText(input.stack);
    }
    const source = input as Record<string | symbol, unknown>;
    for (const key of Reflect.ownKeys(source)) {
        // Error: name/message/stack đã xử lý ở trên; bỏ qua thuộc tính không liệt kê được khác.
        if (!Object.prototype.propertyIsEnumerable.call(source, key)) continue;
        const value = source[key];
        out[key] =
            typeof key === 'string' && denyList.has(key) ? maskValue(key, value) : maskNode(value, denyList, seen);
    }
    return out;
}
