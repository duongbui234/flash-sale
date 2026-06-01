/**
 * Phase 16 Smoke 05 — Cross-user IDOR attempts.
 *
 * Requires:
 *   - Backend running on localhost:8000
 *   - 2 test users seeded (envs SMOKE_USER_A_EMAIL/PWD, SMOKE_USER_B_EMAIL/PWD)
 *   - SMOKE_PRODUCT_ID env — reviewable product
 *
 * Flow:
 *   1. Login user A, create a review
 *   2. Login user B, attempt PATCH/DELETE on user A's review
 *   3. Expect 403/404 (not 200)
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';
const A_EMAIL = process.env.SMOKE_USER_A_EMAIL ?? 'usera@flashsale.com';
const A_PASSWORD = process.env.SMOKE_USER_A_PASSWORD ?? 'Password123!';
const B_EMAIL = process.env.SMOKE_USER_B_EMAIL ?? 'userb@flashsale.com';
const B_PASSWORD = process.env.SMOKE_USER_B_PASSWORD ?? 'Password123!';
const TEST_PRODUCT_ID = process.env.SMOKE_PRODUCT_ID;

interface LoginResponse {
    data?: { accessToken?: string };
}

interface CreateReviewResponse {
    data?: { id?: string };
}

async function login(email: string, pwd: string): Promise<string> {
    const res = await fetch(`${BASE}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: pwd }),
    });
    if (res.status !== 200 && res.status !== 201) {
        throw new Error(`Login ${email} returned ${res.status}`);
    }
    const json = (await res.json()) as LoginResponse;
    if (!json.data?.accessToken) throw new Error('Missing accessToken');
    return json.data.accessToken;
}

async function main() {
    if (!TEST_PRODUCT_ID) {
        console.log('SKIP: SMOKE_PRODUCT_ID env required (reviewable product UUID)');
        process.exit(0);
    }

    let tokenA: string;
    let tokenB: string;
    try {
        tokenA = await login(A_EMAIL, A_PASSWORD);
        tokenB = await login(B_EMAIL, B_PASSWORD);
    } catch (err) {
        console.log(`SKIP: login failed — ${err}`);
        process.exit(0);
    }

    const createRes = await fetch(`${BASE}/api/v1/reviews`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
            productId: TEST_PRODUCT_ID,
            rating: 5,
            body: `IDOR smoke test review ${Date.now()}`,
        }),
    });
    if (createRes.status !== 201 && createRes.status !== 200) {
        console.log(`SKIP: review creation by A returned ${createRes.status} — may need order history first`);
        process.exit(0);
    }
    const createJson = (await createRes.json()) as CreateReviewResponse;
    const reviewId = createJson.data?.id;
    if (!reviewId) {
        console.error('FAIL: review creation missing id');
        process.exit(1);
    }

    const patchRes = await fetch(`${BASE}/api/v1/reviews/${reviewId}`, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({ body: 'Hacked by user B' }),
    });
    if (patchRes.status !== 403 && patchRes.status !== 404) {
        console.error(`FAIL: PATCH by B on A's review expected 403/404, got ${patchRes.status}`);
        process.exit(1);
    }

    const deleteRes = await fetch(`${BASE}/api/v1/reviews/${reviewId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenB}` },
    });
    if (deleteRes.status !== 403 && deleteRes.status !== 404) {
        console.error(`FAIL: DELETE by B on A's review expected 403/404, got ${deleteRes.status}`);
        process.exit(1);
    }

    await fetch(`${BASE}/api/v1/reviews/${reviewId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenA}` },
    });

    console.log('PASS: User B blocked from mutating User A review (PATCH + DELETE both 403/404)');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
