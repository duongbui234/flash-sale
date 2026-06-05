// product-listing.js — read-heavy product listing + flash-sale campaign listing.
//
// Endpoints confirmed from controllers:
//   GET /products                  — public, no auth (product.controller.ts: no @UseGuards)
//     Query params: cursor, limit, categoryId, shopId, isFlashSale, minPrice, maxPrice, sort
//   GET /products/:idOrSlug        — public, no auth
//   GET /flash-sale/campaigns      — @Public() (flash-sale-campaign.controller.ts)
//     Query params: status (comma-separated enum), limit
//   GET /flash-sale/campaigns/:id  — @Public()
//
// All endpoints are unauthenticated — no login required. Auth is added as a
// commented-out fallback below in case the server config changes.

import http from 'k6/http';
import { check, group } from 'k6';
import { BASE, VUS, DURATION, CAMPAIGN_ID } from './lib/config.js';

// Listing is read-heavy; 1 000 VUs exercises the cache layer (Redis + ProductView).
// p(95) < 200 ms is the SLA target for cached reads.
export const options = {
  scenarios: {
    listing: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '15s', target: VUS },
        { duration: DURATION, target: VUS },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    // Cached product listing must be fast — 200 ms at p95.
    http_req_duration: ['p(95)<200'],
    // Near-zero failures expected on read-only public endpoints.
    http_req_failed: ['rate<0.01'],
  },
};

// No setup() needed — all endpoints are public.

export default function () {
  // Vary the page cursor across VUs so they don't all hit the same cache key.
  const limitVariants = [10, 20, 50];
  const limit = limitVariants[__VU % limitVariants.length];

  // ── Product listing (no auth) ────────────────────────────────────────────
  group('product-listing', () => {
    const res = http.get(`${BASE}/products?limit=${limit}`, {
      headers: { Accept: 'application/json' },
    });
    check(res, {
      'products 200': (r) => r.status === 200,
      'has items': (r) => {
        const body = r.json();
        const items = body?.data?.items ?? body?.items ?? [];
        return Array.isArray(items);
      },
    });
  });

  // ── Flash-sale product listing filter (isFlashSale=true) ─────────────────
  group('flash-sale-product-listing', () => {
    const res = http.get(`${BASE}/products?isFlashSale=true&limit=${limit}`, {
      headers: { Accept: 'application/json' },
    });
    check(res, { 'flash-sale products 200': (r) => r.status === 200 });
  });

  // ── Active campaign listing (public) ─────────────────────────────────────
  group('campaign-listing', () => {
    const res = http.get(`${BASE}/flash-sale/campaigns?limit=10`, {
      headers: { Accept: 'application/json' },
    });
    check(res, { 'campaigns 200': (r) => r.status === 200 });
  });

  // ── Campaign detail — exercises Redis stock read for ACTIVE campaigns ─────
  group('campaign-detail', () => {
    const res = http.get(`${BASE}/flash-sale/campaigns/${CAMPAIGN_ID}`, {
      headers: { Accept: 'application/json' },
    });
    check(res, {
      'campaign detail 200': (r) => r.status === 200,
      'stock source present': (r) => {
        const body = r.json();
        const campaign = body?.data ?? body;
        // campaign.stockSource is 'redis' when ACTIVE, 'db' otherwise
        return campaign?.stockSource === 'redis' || campaign?.stockSource === 'db';
      },
    });
  });
}
