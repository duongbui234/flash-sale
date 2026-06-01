/**
 * Phase 16 — Single source of truth for PII field names.
 *
 * Used by:
 *   - Winston PII redact format (mask in log output)
 *   - AuditService.log() (strip before storing JSONB)
 *   - UserAnonymizationService (scrub on delete)
 *
 * Catalog covers both camelCase + snake_case variants since Prisma generates
 * camelCase keys but raw DB column names use snake_case.
 */
export const PII_FIELD_NAMES: ReadonlySet<string> = new Set([
    // Identifiers
    'email',
    'phone',
    'phoneNumber',
    'phone_number',
    'idNumber',
    'id_number',
    'cmnd',
    'cccd',
    // Auth secrets
    'password',
    'passwordHash',
    'password_hash',
    'refreshToken',
    'refresh_token',
    'accessToken',
    'access_token',
    'token',
    'jwt',
    'apiKey',
    'api_key',
    'secret',
    // Personal address
    'address',
    'streetAddress',
    'street_address',
]);

/**
 * Fields masked ONLY in logs (kept raw in DB/audit for forensic recovery).
 */
export const PII_LOG_ONLY_MASK: ReadonlySet<string> = new Set(['ipAddress', 'ip']);
