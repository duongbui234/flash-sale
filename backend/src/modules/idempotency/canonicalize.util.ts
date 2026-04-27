import { createHash } from 'node:crypto';

// ============================================================================
// Canonical JSON serialization — stable hash bất kể thứ tự key trong object.
// Lý do: JSON.stringify({a:1,b:2}) và JSON.stringify({b:2,a:1}) cho 2 chuỗi
// khác nhau → 2 hash khác → false positive "different body" → 422 oan.
//
// Stripe spec không quy định canonical method, nhưng best-practice là sort key.
// Tham khảo RFC 8785 (JSON Canonicalization Scheme) — implement subset cần thiết.
// ============================================================================

export function canonicalizeJson(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
        return '[' + value.map(canonicalizeJson).join(',') + ']';
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalizeJson(obj[k])).join(',') + '}';
}

/**
 * Hash request body → 32-byte Buffer cho cột Bytes/bytea.
 * Body undefined/null → hash của chuỗi rỗng (vẫn có hash để compare).
 */
export function hashRequestBody(body: unknown): Buffer {
    const canonical = body === undefined || body === null ? '' : canonicalizeJson(body);
    return createHash('sha256').update(canonical).digest();
}
