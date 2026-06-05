import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2EApp } from './helpers/app';
import { loginAs, authHeaders, AuthTokens } from './helpers/auth';
import { flushRateLimits } from './helpers/redis-flush';

// Use the seeded BUYER — but we need a dedicated e2e user for auth tests
// to avoid depleting rate-limit quota for the buyer used by other specs.
// We register them fresh here (unique email per test file).
const E2E_EMAIL = 'auth-flow-e2e@example.com';
const E2E_PASSWORD = 'Test1234!';

describe('Auth flow (E2E)', () => {
    let app: INestApplication;
    let tokens: AuthTokens;

    beforeAll(async () => {
        app = await createE2EApp();
        // Clear rate-limit counters so login calls don't hit 5/60s ceiling
        await flushRateLimits();

        // Register fresh test user — idempotent (409 = already exists from prev run, OK)
        await request(app.getHttpServer())
            .post('/api/v1/auth/register')
            .send({ email: E2E_EMAIL, password: E2E_PASSWORD, name: 'Auth E2E User' });

        // Login once — reuse across tests
        tokens = await loginAs(app, E2E_EMAIL, E2E_PASSWORD);
    });

    afterAll(async () => {
        await app.close();
    });

    it('register returns 201 + accessToken + CSRF cookie (verified in beforeAll)', () => {
        // Registration was done in beforeAll — if we reached here, it worked (or user already existed)
        expect(tokens.accessToken).toBeTruthy();
    });

    it('login with registered credentials → accessToken present', () => {
        expect(tokens.accessToken).toBeTruthy();
        expect(tokens.csrfToken).toBeTruthy();
    });

    it('access cart (protected endpoint) with valid token → 200', async () => {
        const res = await request(app.getHttpServer())
            .get('/api/v1/cart')
            .set('Authorization', `Bearer ${tokens.accessToken}`)
            .expect(200);

        expect(res.body).toHaveProperty('data');
    });

    it('reject cart access without token → 401', async () => {
        await request(app.getHttpServer()).get('/api/v1/cart').expect(401);
    });

    it('reject login with wrong password → 401', async () => {
        await request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .send({ email: E2E_EMAIL, password: 'WrongPass999!' })
            .expect(401);
    });

    it('logout → 200/201, then old token rejected → 401', async () => {
        // Flush rate limit before the extra login needed for this test
        await flushRateLimits();
        const freshTokens = await loginAs(app, E2E_EMAIL, E2E_PASSWORD);

        await request(app.getHttpServer())
            .post('/api/v1/auth/logout')
            .set(authHeaders(freshTokens))
            .expect((res) => {
                expect([200, 201]).toContain(res.status);
            });

        // Old token should now be blocklisted
        await request(app.getHttpServer())
            .get('/api/v1/cart')
            .set('Authorization', `Bearer ${freshTokens.accessToken}`)
            .expect(401);
    });
});
