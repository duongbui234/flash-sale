/**
 * Phase 11 Smoke — Run All (Non-Destructive)
 *
 * Chạy lần lượt 01 -> 02 -> 03 -> 04 -> 05 -> 06 -> 07 -> 08 -> 10 -> 12.
 * Skip 09 (stops ES) và 11 (long reindex) — chạy thủ công.
 * Exit ngay khi 1 script fail.
 *
 * Run: pnpm smoke:phase11:all
 */
import { spawnSync } from 'child_process';
import { resolve } from 'path';

const SCRIPTS = [
    '01-index-bootstrap.ts',
    '02-bulk-backfill.ts',
    '03-sync-event.ts',
    '04-search-basic.ts',
    '05-search-facets.ts',
    '06-search-vietnamese.ts',
    '07-autocomplete.ts',
    '08-typo-fuzzy.ts',
    '10-rate-limit.ts',
    '12-dlq-replay.ts',
];

const here = __dirname;
const passed: string[] = [];
const failed: string[] = [];

for (const s of SCRIPTS) {
    const path = resolve(here, s);
    console.log(`\n========== ${s} ==========`);
    const res = spawnSync('npx', ['tsx', path], { stdio: 'inherit', env: process.env });
    if (res.status === 0) {
        passed.push(s);
    } else {
        failed.push(s);
        console.error(`\nSTOP — ${s} FAILED (exit ${res.status})`);
        break;
    }
}

console.log(`\n========== SUMMARY ==========`);
console.log(`PASS: ${passed.length} — ${passed.join(', ')}`);
if (failed.length) {
    console.log(`FAIL: ${failed.length} — ${failed.join(', ')}`);
    process.exit(1);
}
console.log('All non-destructive smokes PASS.');
process.exit(0);
