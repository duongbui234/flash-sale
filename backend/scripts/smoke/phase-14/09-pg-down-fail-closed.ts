/**
 * Phase 14 Smoke 09 — PG unreachable + cache miss → fail-closed (false) + log error.
 *
 * Manual flow:
 *   1. Create a brand-new flag (not yet in L1 since cache was warmed at boot)
 *   2. `docker stop flashsale_postgres`
 *   3. Hit isEnabled for the new flag (forces cache miss → PG read → fail)
 *
 * For HTTP-level verification, easier alternative:
 *   - Stop PG + stop the running backend, ensure backend gracefully reports
 *     /health/ready 503 (already covered by Phase 13 smoke 15).
 *
 * This smoke is a manual operational test. Run only when explicitly verifying
 * the fail-closed contract.
 */
console.log('SKIP: manual operational test — see header for instructions');
process.exit(0);
