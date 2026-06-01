# ADR-024: PII Masking via Deny-list (vs Encryption at Rest)

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

PII (email, phone, ID number, passwords, tokens) appears in:
- Application logs (Winston output → console/file/ES)
- AuditLog JSONB fields (oldValue, newValue)
- User table directly (email, name, phone columns)

Need protection from accidental disclosure.

## Options

**A. Deny-list field mask (CHỌN):** Catalog of PII field names; recursive walker masks values when key matches. Format-aware (email → `fo***@bar.com`).

**B. Encrypt-at-rest:** AES-256-GCM Prisma middleware on User.email/phone columns. Decryption transparent. Defense even if DB dump leaked.

**C. Just log-level redaction (no audit):** Mask logs only; audit table keeps raw PII. Risk: ES log breach exposes audit.

## Decision

**Option A.** Reason:
- Lean approach matches Vietnam project scope (no GDPR strict compliance audit yet)
- Centralized catalog (`PII_FIELD_NAMES`) — adding new PII field = 1-line change
- Format-aware masks (email, phone, CMND) preserve some shape for log readability
- IP address: KEEP raw in audit (forensic recovery); masked only in log output

Option B deferred — when compliance audit demands encrypt-at-rest, add Prisma middleware without rewriting deny-list (additive).

## Trade-offs

- Deny-list misses fields not in catalog (e.g., new field added later without updating constants). Mitigation: 1 source-of-truth file + code review checklist.
- Masking is one-way — original value irrecoverable from log/audit. Forensic team queries live DB.
- snake_case vs camelCase: catalog covers both variants.

## Regret scenario

If compliance audit fails → upgrade to encrypt-at-rest (Prisma middleware). Reversibility: additive, no breaking changes.
