# ADR-023: HTML Sanitization with sanitize-html Allowlist

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

User-generated content (review body, product description, seller bio) renders as HTML in frontend. Need to strip XSS payloads while allowing safe formatting.

## Options

**A. sanitize-html (CHỌN):** Server-side library, configurable allowlist. Mature, well-maintained.

**B. DOMPurify + jsdom:** Industry-standard sanitizer, full HTML5 support. jsdom overhead heavy.

**C. Strip-all-HTML:** Plain text only. Safest but loses formatting UX.

## Decision

**Option A.** Two modes:
- `sanitizePlainText`: strip ALL tags (name/title/slug fields)
- `sanitizeRichText`: allowlist (`b`, `i`, `em`, `strong`, `a`, `p`, `br`, `ul`, `ol`, `li`, `h2`, `h3`, `blockquote`, `code`) for body/description fields

External links: force `rel="noopener noreferrer"` + `target="_blank"` to prevent reverse tabnabbing. Schemes restricted to `http`/`https`/`mailto`. Applied via `class-transformer @Transform` decorator on DTO fields.

## Trade-offs

- Allowlist excludes `<img>` (XSS via `onerror`, SSRF via remote URL). Image uploads go through MinIO with separate validation.
- Sanitization runs on every DTO transformation — overhead negligible for typical body (<10KB).
- Empty input after sanitization returns `''` not `null`. DTOs needing min-length enforce via `@MinLength(1)`.

## Regret scenario

If users want richer formatting (tables, syntax-highlighted code blocks) — extend allowlist. Reversibility: high.
