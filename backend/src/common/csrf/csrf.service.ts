import { Injectable } from '@nestjs/common';
import { randomBytes, timingSafeEqual } from 'crypto';
import { Response } from 'express';
import { CSRF_COOKIE_MAX_AGE_MS, CSRF_COOKIE_NAME, CSRF_TOKEN_BYTES } from './csrf.constants';

@Injectable()
export class CsrfService {
    /**
     * Issue CSRF token cookie. Call after login/register/refresh success.
     * Frontend reads cookie value + echoes via X-XSRF-TOKEN header on mutations.
     */
    issueToken(res: Response): string {
        const token = randomBytes(CSRF_TOKEN_BYTES).toString('hex');
        res.cookie(CSRF_COOKIE_NAME, token, {
            httpOnly: false, // intentional — frontend JS must read this
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: CSRF_COOKIE_MAX_AGE_MS,
            path: '/',
        });
        return token;
    }

    clearToken(res: Response): void {
        res.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
    }

    /** Constant-time compare to prevent timing oracle attack. */
    verify(cookieValue: string, headerValue: string): boolean {
        if (!cookieValue || !headerValue) return false;
        if (cookieValue.length !== headerValue.length) return false;
        try {
            return timingSafeEqual(Buffer.from(cookieValue), Buffer.from(headerValue));
        } catch {
            return false;
        }
    }
}
