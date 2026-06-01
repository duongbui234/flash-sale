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

/**
 * Recursively walk object/array. Mask values whose keys match denyList.
 * Returns NEW object — does not mutate input.
 */
export function maskPiiDeep<T>(input: T, denyList: ReadonlySet<string> = PII_FIELD_NAMES): T {
    if (input === null || input === undefined || typeof input !== 'object') return input;
    if (Array.isArray(input)) {
        const mapped: unknown[] = input.map((v: unknown) => maskPiiDeep(v, denyList));
        return mapped as T;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
        out[k] = denyList.has(k) ? maskValue(k, v) : maskPiiDeep(v, denyList);
    }
    return out as T;
}
