import { execSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';

const dir = __dirname;
const files = readdirSync(dir)
    .filter((f) => /^\d{2}-.+\.ts$/.test(f) && f !== 'run-all.ts')
    .sort();

let failures = 0;
for (const f of files) {
    process.stdout.write(`▶ ${f}... `);
    try {
        execSync(`tsx ${join(dir, f)}`, { stdio: 'inherit' });
    } catch {
        failures++;
        console.error(`✗ FAIL ${f}`);
    }
}
process.exit(failures === 0 ? 0 : 1);
