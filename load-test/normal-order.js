// normal-order.js — normal checkout flow load test.
//
// Flow confirmed from controllers:
//   1. POST /cart/items               (cart.controller.ts — RequirePermissions cart:create)
//   2. POST /checkout                 (checkout.controller.ts — RequirePermissions order:create)
//      Header: Idempotency-Key required
//      Body: { shippingAddress: {...}, couponCodes?: [] }
//      Response: { groupId, orders[], totalAmount }
//   3. POST /payments                 (payment.controller.ts — RequirePermissions payment:create)
//      Header: Idempotency-Key required
//      Body: { groupId, provider: 'MOCK', returnUrl }
//      Response: { paymentId, paymentUrl, amount, provider, expiredAt }
//
// Note: The MOCK payment provider skips the external gateway redirect so the
// full happy-path can be exercised in load tests without hitting real providers.

import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { BASE, VUS, DURATION, NORMAL_SKU_ID, BUYER_EMAIL, BUYER_PASSWORD } from './lib/config.js';
import { loginAs, authHeaders } from './lib/auth.js';
import { idemKey } from './lib/idempotency.js';

export const options = {
  scenarios: {
    checkout: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '20s', target: VUS },
        { duration: DURATION, target: VUS },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    // Checkout is not as latency-sensitive as flash-sale, but 500 ms p95 is still the target.
    http_req_duration: ['p(95)<500'],
    // Tighter failure rate — normal checkout should have near-zero hard errors.
    http_req_failed: ['rate<0.01'],
  },
};

export function setup() {
  const auth = loginAs(BUYER_EMAIL, BUYER_PASSWORD);
  if (!auth) {
    throw new Error(`setup: loginAs(${BUYER_EMAIL}) returned null. Check credentials and test DB seeding.`);
  }
  return { accessToken: auth.accessToken, csrfToken: auth.csrfToken };
}

export default function (data) {
  const headers = authHeaders(data.accessToken, data.csrfToken);

  // ── Step 1: Add item to cart ─────────────────────────────────────────────
  let groupId;

  group('add-to-cart', () => {
    const res = http.post(
      `${BASE}/cart/items`,
      JSON.stringify({ skuId: NORMAL_SKU_ID, quantity: 1 }),
      { headers },
    );
    check(res, { 'cart item added (200)': (r) => r.status === 200 });
    if (res.status !== 200) {
      console.warn(`add-to-cart failed: status=${res.status} body=${res.body}`);
    }
  });

  // ── Step 2: Checkout (cart → orders) ────────────────────────────────────
  group('checkout', () => {
    const res = http.post(
      `${BASE}/checkout`,
      JSON.stringify({
        shippingAddress: {
          recipientName: `Load Tester VU${__VU}`,
          recipientPhone: '0901234567',
          provinceCode: '01',
          wardCode: '00001',
          addressLine: '15 Le Thanh Tong',
        },
      }),
      {
        headers: {
          ...headers,
          'Idempotency-Key': idemKey('co'),
        },
      },
    );

    const ok = check(res, {
      'checkout 201': (r) => r.status === 201,
    });

    if (ok) {
      const body = res.json();
      groupId = body?.data?.groupId ?? body?.groupId;
    } else {
      console.warn(`checkout failed: status=${res.status} body=${res.body}`);
    }
  });

  // ── Step 3: Initiate payment (MOCK provider) ─────────────────────────────
  if (groupId) {
    group('payment', () => {
      const res = http.post(
        `${BASE}/payments`,
        JSON.stringify({
          groupId,
          provider: 'MOCK',
          returnUrl: 'http://localhost:3000/payment/result',
        }),
        {
          headers: {
            ...headers,
            'Idempotency-Key': idemKey('pay'),
          },
        },
      );
      check(res, { 'payment created (201)': (r) => r.status === 201 });
      if (res.status !== 201) {
        console.warn(`payment failed: status=${res.status} body=${res.body}`);
      }
    });
  }

  // Small pause between iterations to avoid thundering herd within each VU.
  sleep(0.5);
}
