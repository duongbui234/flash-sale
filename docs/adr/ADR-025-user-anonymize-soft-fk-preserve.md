# ADR-025: User Anonymize (vs Hard Delete Cascade)

**Date:** 2026-05-28
**Status:** Accepted
**Phase:** 16

## Context

GDPR-style "right to be forgotten" needs handling. User table has FK references from Order, Review, AuditLog. Hard delete cascades break business records.

## Options

**A. Soft anonymize (CHỌN):** Set User.email = `deleted-<hash>@anonymized.local`, name = "Deleted User", phone/avatar/password cleared. FK references preserved.

**B. Hard delete + cascade:** ON DELETE CASCADE on User FK → loses Order/Review history. Conflicts with business records retention.

**C. Hard delete + nullify FK:** SET NULL on Order.userId → "orphan order". Reports break ("anonymous user bought 1000 items").

## Decision

**Option A.** Reason:
- Preserves business records intact
- Removes PII (per right-to-be-forgotten intent)
- Idempotent operation (anonymize twice = no-op)
- Hash original email for forensic lookup if legal subpoena needs reverse-lookup

Active JWT sessions invalidated best-effort via Redis `blocklist:sid:*` (Phase 0 pattern). Worst case: JWT valid till expiry (15min); refresh cookie cleared on next request.

Admin operation gated by `PERMISSIONS.USER.ANONYMIZE` (added Phase 16). ADMIN role inherits via `__ALL__`.

## Trade-offs

- Anonymized user can never be "undeleted" (email hash one-way).
- Orders/Reviews still reference user row (now anonymized) — reports show "Deleted User" entries.
- True hard-delete required for legal mandates (court order) → manual DBA process; not via API.

## Regret scenario

If business needs reversal (e.g., wrong user anonymized) → restore from DB backup. Service intentionally has no "un-anonymize" API to prevent abuse.
