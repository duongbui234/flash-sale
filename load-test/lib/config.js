// Base configuration — driven entirely by env vars so the same scripts run
// locally (low VUs, localhost) and on k8s staging (high VUs, remote BASE_URL).

export const BASE = __ENV.BASE_URL || 'http://localhost:8000/api/v1';

// Local default 500 VUs is for correctness / baseline runs only.
// 10 000 VUs (headline number) requires k8s staging cluster.
export const VUS = Number(__ENV.VUS || '500');

export const DURATION = __ENV.DURATION || '1m';

// Flash-sale campaign seeded in the test DB.
export const CAMPAIGN_ID = __ENV.CAMPAIGN_ID || 'dddddddd-0000-0000-0000-000000000001';

// ProductSku seeded in the test DB and added to the campaign above.
export const SKU_ID = __ENV.SKU_ID || 'cccccccc-0000-0000-0000-000000000002';

// Normal-order scenario: a real SKU that exists in the product catalogue
// (not flash-sale). Override via env when running against a real staging DB.
export const NORMAL_SKU_ID = __ENV.NORMAL_SKU_ID || 'aaaaaaaa-0000-0000-0000-000000000001';

// Credentials for the shared buyer test account (seeded in test DB).
export const BUYER_EMAIL    = __ENV.BUYER_EMAIL    || 'buyer@test.com';
export const BUYER_PASSWORD = __ENV.BUYER_PASSWORD || 'Test1234!';
