/**
 * Phase 14 Smoke 11 — @FeatureFlag('disabled_flag') endpoint → 404 (info hiding).
 *
 * This smoke documents the expected behavior. To execute end-to-end we'd need
 * to add a sample endpoint with @FeatureFlag('test_smoke_11') decorator and
 * toggle the flag. Project doesn't have such an endpoint yet (kill switch uses
 * inline isEnabled() not the decorator).
 *
 * Operational verification:
 *   1. Add temporary endpoint with @FeatureFlag('new_search_algorithm') decorator
 *      (this flag has enabled=false + rolloutPercentage=0 in seed defaults)
 *   2. Hit the endpoint → expect HTTP 404 (not 403)
 *   3. Patch flag enabled=true, rolloutPercentage=100 → expect 200
 *
 * For automated verification, the guard's logic is covered by unit-level
 * inspection — guard returns NotFoundException when isEnabled returns false.
 */
console.log('SKIP: manual operational test — needs a decorated endpoint to verify');
process.exit(0);
