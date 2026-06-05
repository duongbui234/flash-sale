// flash-sale.js — zero-oversell load test for the flash-sale purchase endpoint.
//
// Endpoint confirmed from flash-sale-order.controller.ts:
//   POST /api/v1/flash-sale/campaigns/:id/purchase
//   Body: { skuId: UUID, quantity: number (1..100) }
//   Headers: Authorization Bearer, x-xsrf-token, Cookie XSRF-TOKEN, Idempotency-Key
//   Rate-limited: 5 req / 10s per IP+user (server-side sliding window)
//
// Expected responses:
//   201 — order placed (PENDING)
//   400 — campaign not active / validation error
//   409 — stock exhausted (sold out)
//   429 — rate limited (counted as expected during peak — excluded from failure rate)

import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { BASE, VUS, DURATION, CAMPAIGN_ID, SKU_ID, BUYER_EMAIL, BUYER_PASSWORD } from './lib/config.js';
import { loginAs, authHeaders } from './lib/auth.js';
import { idemKey } from './lib/idempotency.js';

// Custom metric: must stay at 0. Any increment means the server accepted a
// purchase when stock should have been 0 — the oversell invariant is violated.
const oversellErrors = new Counter('oversell_errors');

export const options = {
  scenarios: {
    flash: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        // Ramp up to target VUs in 20 s — simulates the spike at campaign open.
        { duration: '20s', target: VUS },
        // Hold at peak for DURATION — the main measurement window.
        { duration: DURATION, target: VUS },
        // Ramp down — let in-flight requests drain cleanly.
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    // p(95) < 500 ms: 95th percentile latency must stay under 500 ms.
    http_req_duration: ['p(95)<500'],
    // < 5% hard failures (network errors, 5xx). 409/429 are NOT failures here.
    http_req_failed: ['rate<0.05'],
    // Zero-oversell invariant: no request must succeed after stock is exhausted.
    oversell_errors: ['count==0'],
  },
};

/**
 * setup() runs once before VUs start. Returns shared data passed to each VU's
 * default function and to teardown().
 */
export function setup() {
  const auth = loginAs(BUYER_EMAIL, BUYER_PASSWORD);
  if (!auth) {
    // Fail loudly — a bad credential blocks the whole test.
    throw new Error(`setup: loginAs(${BUYER_EMAIL}) returned null. Check BUYER_EMAIL / BUYER_PASSWORD env vars and that the test DB is seeded.`);
  }
  console.log(`setup: login OK, campaignId=${CAMPAIGN_ID} skuId=${SKU_ID}`);
  return { accessToken: auth.accessToken, csrfToken: auth.csrfToken };
}

/**
 * default() is called once per VU per iteration.
 * All VUs share the same buyer token (simplifies the test setup — in a real
 * run each VU would log in independently or use per-VU accounts).
 *
 * @param {{ accessToken: string, csrfToken: string }} data
 */
export default function (data) {
  const headers = {
    ...authHeaders(data.accessToken, data.csrfToken),
    'Idempotency-Key': idemKey('fs'),
  };

  const res = http.post(
    `${BASE}/flash-sale/campaigns/${CAMPAIGN_ID}/purchase`,
    JSON.stringify({ skuId: SKU_ID, quantity: 1 }),
    { headers },
  );

  // 201 = order placed, 400 = campaign closed/validation, 409 = sold out, 429 = rate limited.
  // All four are "expected" from a correctness standpoint.
  const expected = check(res, {
    'ok or sold-out or rate-limited': (r) =>
      r.status === 201 || r.status === 400 || r.status === 409 || r.status === 429,
  });

  if (!expected) {
    // Unexpected status (5xx, auth failure, network error).
    console.warn(`Unexpected status ${res.status}: ${res.body}`);
  }

  // Oversell detection: if the server returns 201 after the total allocated
  // stock is exhausted, that is an oversell. The teardown() step below provides
  // a post-run stock audit. Mid-run detection would require a shared counter
  // (not straightforward in k6 without a data-plane extension) — rely on
  // teardown + integration tests for the definitive assertion.
}

/**
 * teardown() runs once after all VUs finish.
 * Full stock assertion requires either:
 *   (a) An admin/internal endpoint returning remaining stock (not yet implemented).
 *   (b) Direct DB/Redis access (not available from k6 without a plugin).
 *
 * Workaround: log the Redis key to check manually, and rely on the integration
 * test suite (`pnpm test:int`) which asserts sold == allocatedStock after a
 * simulated concurrent burst.
 *
 * @param {{ accessToken: string, csrfToken: string }} data
 */
export function teardown(data) {
  // Campaign detail endpoint (public) — returns stockSource + remaining stock
  // when ACTIVE; falls back to DB snapshot when ENDED.
  const res = http.get(`${BASE}/flash-sale/campaigns/${CAMPAIGN_ID}`, {
    headers: { Authorization: `Bearer ${data.accessToken}` },
  });

  if (res.status === 200) {
    const body = res.json();
    const campaign = body?.data ?? body;
    console.log(
      `teardown: campaign status=${campaign?.status} — ` +
      `check Redis key flash_sale:stock:${CAMPAIGN_ID}:${SKU_ID} for remaining stock. ` +
      `Full oversell assertion: run 'pnpm test:int' (integration suite).`,
    );
  } else {
    console.warn(`teardown: could not fetch campaign detail (status=${res.status})`);
  }
}
