/**
 * Phase 16 Smoke 06 — Run audit-raw-sql.sh, expect exit 0.
 */
import { spawnSync } from 'child_process';
import { resolve } from 'path';

const script = resolve(__dirname, '../../security/audit-raw-sql.sh');
const result = spawnSync('bash', [script], { encoding: 'utf8' });

console.log(result.stdout);
if (result.stderr) console.error(result.stderr);

if (result.status !== 0) {
    console.error(`FAIL: audit-raw-sql.sh exit ${result.status}`);
    process.exit(1);
}
console.log('PASS: audit-raw-sql.sh exit 0');
process.exit(0);
