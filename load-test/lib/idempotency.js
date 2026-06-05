// idempotency.js — generate per-iteration unique Idempotency-Key values.
//
// The server uses the Stripe-spec idempotency model: same key + same payload
// returns the cached response. Using __VU + __ITER + Date.now() gives a key
// that is unique per iteration while being reproducible for debugging (VU and
// ITER are stable within a run).
//
// Format matches the server's minimum-10-char requirement (payment.controller.ts).

/**
 * Generate a unique idempotency key for the current VU + iteration.
 *
 * @param {string} prefix - Short label identifying the operation, e.g. 'fs' or 'co'.
 * @returns {string} e.g. "fs-42-7-1717600000000"
 */
export function idemKey(prefix) {
  return `${prefix}-${__VU}-${__ITER}-${Date.now()}`;
}
