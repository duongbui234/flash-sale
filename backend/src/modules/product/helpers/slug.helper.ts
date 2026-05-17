import slug from 'slug';

// ============================================================================
// Phase 5.9 — slug helper cho Product.
//
// Format: lower(unaccent(name)) + '-' + 12-char tail of UUID v7.
//
// Tại sao append id tail thay vì chỉ slug(name):
//   - Backfill detect 15+ product trùng `name` (seed faker). slug-only sẽ
//     UNIQUE constraint fail.
//   - UUID v7 layout: 48-bit timestamp + 4-bit ver + ... + 48-bit rand.
//     Lấy 12 hex chars cuối (random tail) → tie-breaker deterministic.
//
// Khớp với SQL backfill ở migration `20260516191205_phase_5_9_slug_sold_count`
// để slug do app gen sau khi tạo product trùng pattern slug đã backfill cho
// 50k product seed.
// ============================================================================

/**
 * Sinh slug SEO-friendly cho product từ (name, id).
 *
 * @example
 *   generateProductSlug("Áo Thun Nam Đẹp", "019e03b9-5ac9-732f-8f28-e98ceffd5423")
 *   // → "ao-thun-nam-dep-e98ceffd5423"
 */
export function generateProductSlug(name: string, id: string): string {
    // slug lib: mode 'rfc3986' = lowercase + URL-safe + replace special chars → '-'.
    // Charmap built-in của lib handle Vietnamese diacritics (đ→d, ă→a, ...) khớp với
    // immutable_unaccent ở SQL backfill.
    const base = slug(name, { mode: 'rfc3986' });
    // Strip dashes của UUID, lấy 12 hex tail.
    const idTail = id.replace(/-/g, '').slice(-12);
    // base có thể empty nếu name chỉ chứa special chars → fallback toàn id tail.
    return base ? `${base}-${idTail}` : idTail;
}
