import helmet from 'helmet';

/**
 * Phase 16 — Strict Helmet config for API endpoints (JSON only, no inline scripts).
 * Defense-in-depth even though backend returns JSON.
 */
export const apiHelmet = helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'none'"],
            frameAncestors: ["'none'"],
            baseUri: ["'none'"],
            formAction: ["'none'"],
        },
    },
    strictTransportSecurity: {
        maxAge: 31536000, // 1 year
        includeSubDomains: true,
        preload: false, // enable when HSTS preload registered post-launch
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hidePoweredBy: true,
    // COEP strict breaks MinIO presigned URLs — keep disabled.
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
});

/**
 * Relaxed Helmet for Swagger UI (`/api/docs`) — requires inline scripts/styles.
 * Mitigate XSS surface via K8s Ingress IP allowlist (Phase 14) for internal access.
 */
export const swaggerHelmet = helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://fonts.gstatic.com'],
            imgSrc: ["'self'", 'data:'],
        },
    },
    strictTransportSecurity: false,
});
