import request from 'supertest';
import { INestApplication } from '@nestjs/common';

export interface AuthTokens {
    accessToken: string;
    csrfToken: string;
}

/**
 * Login helper — returns accessToken + CSRF token for use in E2E specs.
 *
 * Auth response shape (wrapped by TransformInterceptor):
 *   { statusCode: 201, message: '...', data: { accessToken, permissions } }
 *
 * CSRF token is set as 'XSRF-TOKEN' cookie (httpOnly=false, JS-readable).
 */
export async function loginAs(app: INestApplication, email: string, password: string): Promise<AuthTokens> {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(201);

    const accessToken: string = res.body.data.accessToken as string;

    // Extract XSRF-TOKEN cookie value from Set-Cookie response header
    const setCookie: string[] | string = res.headers['set-cookie'] ?? [];
    const cookieArray = Array.isArray(setCookie) ? setCookie : [setCookie];
    const xsrfCookie = cookieArray.find((c: string) => c.startsWith('XSRF-TOKEN'));
    const csrfToken = xsrfCookie ? (xsrfCookie.split('=')[1]?.split(';')[0] ?? '') : '';

    return { accessToken, csrfToken };
}

/**
 * Returns headers object with Authorization + CSRF header + Cookie.
 *
 * The CsrfGuard validates by comparing:
 *   - req.cookies['XSRF-TOKEN']  (parsed from Cookie header by cookieParser)
 *   - req.headers['x-xsrf-token']
 *
 * In Supertest, cookies are NOT sent automatically. We must set both:
 *   - 'x-xsrf-token' header (the echoed value)
 *   - 'Cookie' header with 'XSRF-TOKEN=<value>' (so cookieParser finds it)
 *
 * Use for mutation requests (POST/PATCH/DELETE) that require JWT + CSRF.
 */
export function authHeaders(tokens: AuthTokens): Record<string, string> {
    return {
        Authorization: `Bearer ${tokens.accessToken}`,
        'x-xsrf-token': tokens.csrfToken,
        Cookie: `XSRF-TOKEN=${tokens.csrfToken}`,
    };
}
