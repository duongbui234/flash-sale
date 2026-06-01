/**
 * Phase 16 Smoke 03 — Verify sanitize-html DTO transformer strips XSS.
 * Pure function test — no HTTP/DB needed.
 */
import {
    sanitizePlainText,
    sanitizeRichText,
} from '../../../src/common/sanitize/sanitize';

interface TestCase {
    name: string;
    fn: (input: string) => string;
    input: string;
    mustContain?: string[];
    mustNotContain?: string[];
}

const TESTS: TestCase[] = [
    {
        name: 'plain: strip script',
        fn: sanitizePlainText,
        input: 'Hello<script>alert(1)</script>World',
        mustContain: ['HelloWorld'],
        mustNotContain: ['<script>', 'alert'],
    },
    {
        name: 'plain: strip all tags',
        fn: sanitizePlainText,
        input: 'Title <b>Bold</b> <i>Italic</i>',
        mustContain: ['Title Bold Italic'],
        mustNotContain: ['<b>', '<i>'],
    },
    {
        name: 'rich: allow b/i/strong',
        fn: sanitizeRichText,
        input: 'Hello <b>bold</b> <i>italic</i> <strong>strong</strong>',
        mustContain: ['<b>bold</b>', '<i>italic</i>', '<strong>strong</strong>'],
        mustNotContain: ['<script>'],
    },
    {
        name: 'rich: strip script tag',
        fn: sanitizeRichText,
        input: '<p>Safe</p><script>alert(1)</script>',
        mustContain: ['<p>Safe</p>'],
        mustNotContain: ['<script>', 'alert'],
    },
    {
        name: 'rich: strip javascript: href',
        fn: sanitizeRichText,
        input: '<a href="javascript:alert(1)">click</a>',
        mustNotContain: ['javascript:', 'alert'],
    },
    {
        name: 'rich: add rel=noopener on external link',
        fn: sanitizeRichText,
        input: '<a href="https://example.com">link</a>',
        mustContain: ['rel="noopener noreferrer"', 'target="_blank"'],
    },
    {
        name: 'rich: strip onclick handler',
        fn: sanitizeRichText,
        input: '<a href="https://x.com" onclick="alert(1)">x</a>',
        mustNotContain: ['onclick', 'alert'],
    },
    {
        name: 'rich: strip iframe',
        fn: sanitizeRichText,
        input: '<iframe src="evil.com"></iframe><p>real</p>',
        mustContain: ['<p>real</p>'],
        mustNotContain: ['<iframe>', '<iframe '],
    },
];

let pass = 0;
let fail = 0;
for (const t of TESTS) {
    const out = t.fn(t.input);
    let ok = true;
    for (const m of t.mustContain ?? []) {
        if (!out.includes(m)) {
            console.error(`FAIL [${t.name}]: expected output to contain "${m}", got: ${out}`);
            ok = false;
        }
    }
    for (const m of t.mustNotContain ?? []) {
        if (out.includes(m)) {
            console.error(`FAIL [${t.name}]: expected output NOT to contain "${m}", got: ${out}`);
            ok = false;
        }
    }
    if (ok) {
        pass++;
    } else {
        fail++;
    }
}

if (fail > 0) {
    console.error(`FAIL: ${fail}/${TESTS.length} test cases failed`);
    process.exit(1);
}
console.log(`PASS: all ${pass}/${TESTS.length} sanitize cases verified`);
process.exit(0);
