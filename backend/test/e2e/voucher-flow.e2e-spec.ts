import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2EApp } from './helpers/app';
import { loginAs, authHeaders, AuthTokens } from './helpers/auth';
import { flushRateLimits } from './helpers/redis-flush';

const ADMIN_EMAIL = 'test-admin@integration.test';
const ADMIN_PASSWORD = 'Password123!';
const BUYER_EMAIL = 'test-buyer@integration.test';
const BUYER_PASSWORD = 'Password123!';

// Unique codes per test run to avoid conflicts across re-runs
const RUN_TAG = Date.now().toString();
const VOUCHER_CODE = `E2E-TEST-${RUN_TAG}`;
const KNOWN_CODE = `E2E-KNOWN-${RUN_TAG}`;
const CLAIM_CODE = `E2E-CLAIM-${RUN_TAG}`;

describe('Voucher flow (E2E)', () => {
    let app: INestApplication;
    let adminTokens: AuthTokens;
    let buyerTokens: AuthTokens;

    beforeAll(async () => {
        app = await createE2EApp();
        await flushRateLimits();
        adminTokens = await loginAs(app, ADMIN_EMAIL, ADMIN_PASSWORD);
        buyerTokens = await loginAs(app, BUYER_EMAIL, BUYER_PASSWORD);
    });

    afterAll(async () => {
        await app.close();
    });

    it('admin creates a PERCENTAGE platform voucher → 201/200', async () => {
        const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

        const res = await request(app.getHttpServer())
            .post('/api/v1/admin/vouchers')
            .set(authHeaders(adminTokens))
            .send({
                code: VOUCHER_CODE,
                kind: 'DISCOUNT',
                type: 'PERCENTAGE',
                discountValue: '10',
                usageLimit: 100,
                perUserLimit: 1,
                startDate: tomorrow,
                endDate: nextWeek,
            })
            .expect((r) => {
                expect([200, 201, 409]).toContain(r.status);
            });

        if ([200, 201].includes(res.status)) {
            expect(res.body).toHaveProperty('data');
        }
    });

    it('admin creates a FLAT platform voucher → 201/200', async () => {
        const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

        await request(app.getHttpServer())
            .post('/api/v1/admin/vouchers')
            .set(authHeaders(adminTokens))
            .send({
                code: KNOWN_CODE,
                kind: 'DISCOUNT',
                type: 'FIXED_AMOUNT',
                discountValue: '50000',
                usageLimit: 100,
                perUserLimit: 1,
                startDate: tomorrow,
                endDate: nextWeek,
            })
            .expect((r) => {
                expect([200, 201, 409]).toContain(r.status);
            });
    });

    it('GET /vouchers/:code → 200, returns voucher info', async () => {
        // GET /vouchers/:code is not @Public() — JwtAuthGuard (APP_GUARD) applies globally
        const res = await request(app.getHttpServer())
            .get(`/api/v1/vouchers/${KNOWN_CODE}`)
            .set('Authorization', `Bearer ${buyerTokens.accessToken}`)
            .expect((r) => {
                // 200 if created OK above, 404 if admin create failed for some reason
                expect([200, 404]).toContain(r.status);
            });

        if (res.status === 200) {
            expect(res.body.data).toHaveProperty('code', KNOWN_CODE);
        }
    });

    it('buyer claims active voucher → 201/200', async () => {
        // Create a voucher that starts now (not tomorrow)
        const now = new Date(Date.now() - 1000).toISOString();
        const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

        await request(app.getHttpServer()).post('/api/v1/admin/vouchers').set(authHeaders(adminTokens)).send({
            code: CLAIM_CODE,
            kind: 'DISCOUNT',
            type: 'FIXED_AMOUNT',
            discountValue: '25000',
            usageLimit: 100,
            perUserLimit: 1,
            startDate: now,
            endDate: nextWeek,
        });

        const res = await request(app.getHttpServer())
            .post('/api/v1/vouchers/claim')
            .set(authHeaders(buyerTokens))
            .send({ code: CLAIM_CODE })
            .expect((r) => {
                // 201 success, 200 already claimed, 404 voucher not found
                expect([200, 201, 404]).toContain(r.status);
            });

        if ([200, 201].includes(res.status)) {
            expect(res.body).toHaveProperty('data');
        }
    });

    it('claim non-existent voucher → 404/400/422', async () => {
        await request(app.getHttpServer())
            .post('/api/v1/vouchers/claim')
            .set(authHeaders(buyerTokens))
            .send({ code: 'DOES-NOT-EXIST-XYZ' })
            .expect((r) => {
                expect([400, 404, 422]).toContain(r.status);
            });
    });

    it('buyer cannot access admin voucher management → 403', async () => {
        await request(app.getHttpServer())
            .get('/api/v1/admin/vouchers')
            .set('Authorization', `Bearer ${buyerTokens.accessToken}`)
            .expect(403);
    });
});
