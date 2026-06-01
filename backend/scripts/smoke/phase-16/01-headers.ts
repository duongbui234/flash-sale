/**
 * Phase 16 Smoke 01 — Verify Helmet security headers on /api/v1/* endpoints.
 */
const BASE = process.env.SMOKE_BASE_URL ?? 'http://localhost:8000';

interface HeaderCheck {
    name: string;
    pattern: RegExp;
}

const CHECKS: HeaderCheck[] = [
    { name: 'content-security-policy', pattern: /default-src 'none'/ },
    { name: 'strict-transport-security', pattern: /max-age=31536000/ },
    { name: 'x-frame-options', pattern: /DENY/ },
    { name: 'referrer-policy', pattern: /strict-origin/ },
    { name: 'x-content-type-options', pattern: /nosniff/ },
];

async function main() {
    const res = await fetch(`${BASE}/api/v1/health/live`);
    if (res.status !== 200) {
        console.error(`FAIL: /health/live returned ${res.status}`);
        process.exit(1);
    }

    const missing: string[] = [];
    for (const check of CHECKS) {
        const value = res.headers.get(check.name);
        if (!value || !check.pattern.test(value)) {
            missing.push(`${check.name}=${value ?? 'MISSING'}`);
        }
    }

    if (missing.length > 0) {
        console.error(`FAIL: missing/wrong headers: ${missing.join('; ')}`);
        process.exit(1);
    }

    console.log(`PASS: ${CHECKS.length} security headers present on /api/v1/*`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
