/**
 * Phase 16 Smoke 02 — CSRF double-submit cookie roundtrip.
 *
 * Tests:
 *   1. POST without cookie → 403 (CSRF block) or 401 (JwtAuth block first)
 *   2. Login (exempt) → grab XSRF-TOKEN cookie
 *   3. POST with mismatched header → 403
 *
 * NOTE: We don't test "matched cookie+header → success" because that requires
 * full request with cookie jar + ADMIN permission setup. The mismatch test
 * proves CsrfGuard is active and the cookie is being read correctly.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@flashsale.com';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'Admin123!';

function parseCookies(setCookie: string[] | null): Record<string, string> {
    if (!setCookie) return {};
    const out: Record<string, string> = {};
    for (const line of setCookie) {
        const [first] = line.split(';');
        const [key, ...rest] = first.split('=');
        out[key.trim()] = rest.join('=').trim();
    }
    return out;
}

async function main() {
    // 1) POST without CSRF → expect 403 (or 401 if JwtAuth blocks first)
    const r1 = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'csrf_test', enabled: false }),
    });
    if (r1.status !== 403 && r1.status !== 401) {
        console.error(`FAIL: POST without cookie expected 403/401, got ${r1.status}`);
        process.exit(1);
    }

    // 2) Login (CSRF exempt) → grab XSRF-TOKEN
    const loginRes = await fetch(`${BASE}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    if (loginRes.status !== 200 && loginRes.status !== 201) {
        console.error(`SKIP: login returned ${loginRes.status} — check admin credentials env`);
        process.exit(0);
    }
    const setCookies = loginRes.headers.getSetCookie?.() ?? null;
    const cookies = parseCookies(setCookies);
    const xsrf = cookies['XSRF-TOKEN'];
    if (!xsrf) {
        console.error('FAIL: login response missing XSRF-TOKEN cookie');
        process.exit(1);
    }

    // Login body has accessToken
    const loginJson = (await loginRes.json()) as { data?: { accessToken?: string } };
    const accessToken = loginJson.data?.accessToken;
    if (!accessToken) {
        console.error('FAIL: login response missing accessToken');
        process.exit(1);
    }

    const cookieHeader = `XSRF-TOKEN=${xsrf}`;

    // 3) POST with MISMATCHED header → expect 403
    const r3 = await fetch(`${BASE}/api/v1/admin/feature-flags`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
            'X-XSRF-TOKEN': 'mismatched-token-value-different-length',
            Cookie: cookieHeader,
        },
        body: JSON.stringify({ name: `csrf_test_${Date.now()}`, enabled: false }),
    });
    if (r3.status !== 403) {
        console.error(`FAIL: mismatched header expected 403, got ${r3.status}`);
        process.exit(1);
    }
    const r3body = await r3.text();
    if (!r3body.includes('CSRF')) {
        console.error(`FAIL: 403 response did not mention CSRF: ${r3body}`);
        process.exit(1);
    }

    console.log('PASS: CSRF protection verified — XSRF-TOKEN issued on login, mismatch blocked');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
