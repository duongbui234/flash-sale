/**
 * Phase 16 Smoke 04 — PII masker pure function tests.
 * No HTTP/DB needed.
 */
import { maskValue, maskPiiDeep } from '../../../src/common/pii/pii.masker';

interface Case {
    name: string;
    fn: () => string | object;
    expectMatch: (out: string | object) => boolean;
}

const CASES: Case[] = [
    {
        name: 'email format-aware mask',
        fn: () => maskValue('email', 'alice@example.com'),
        expectMatch: (o) => o === 'al***@example.com',
    },
    {
        name: 'phone format-aware mask',
        fn: () => maskValue('phone', '0912345678'),
        expectMatch: (o) => o === '09****5678',
    },
    {
        name: 'cmnd format-aware mask',
        fn: () => maskValue('cmnd', '123456789'),
        expectMatch: (o) => o === '12****6789',
    },
    {
        name: 'generic mask',
        fn: () => maskValue('password', 'super-secret-value'),
        expectMatch: (o) => o === '********',
    },
    {
        name: 'deep nested object',
        fn: () => maskPiiDeep({
            user: {
                email: 'foo@bar.com',
                profile: {
                    phone: '0912345678',
                    password: 'plain',
                },
            },
            keep: 'no-mask',
        }),
        expectMatch: (o) => {
            const x = o as { user: { email: string; profile: { phone: string; password: string } }; keep: string };
            return (
                x.user.email === 'fo***@bar.com' &&
                x.user.profile.phone === '09****5678' &&
                x.user.profile.password === '********' &&
                x.keep === 'no-mask'
            );
        },
    },
    {
        name: 'array preservation',
        fn: () => maskPiiDeep([{ email: 'a@b.com' }, { email: 'c@d.com' }]),
        expectMatch: (o) => {
            const x = o as Array<{ email: string }>;
            return x.length === 2 && x[0].email === 'a***@b.com' && x[1].email === 'c***@d.com';
        },
    },
    {
        name: 'null/undefined passthrough',
        fn: () => maskPiiDeep({ email: null, name: undefined } as unknown as object),
        expectMatch: (o) => {
            const x = o as Record<string, unknown>;
            // email in deny list → masked to '' (maskValue null returns '')
            return x.email === '' && x.name === undefined;
        },
    },
];

let pass = 0;
let fail = 0;
for (const c of CASES) {
    const out = c.fn();
    if (c.expectMatch(out)) {
        pass++;
    } else {
        console.error(`FAIL [${c.name}]: got ${JSON.stringify(out)}`);
        fail++;
    }
}

if (fail > 0) {
    console.error(`FAIL: ${fail}/${CASES.length} test cases failed`);
    process.exit(1);
}
console.log(`PASS: all ${pass}/${CASES.length} PII mask cases verified`);
process.exit(0);
