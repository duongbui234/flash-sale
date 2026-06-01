/**
 * Phase 14 Smoke 03 — Hash is deterministic, bounded, and discriminates inputs.
 */
import { hashBucket } from '../../../src/core/feature-flags/feature-flags.evaluator';

async function main() {
    const cases: [string, string][] = [
        ['flag_a', 'user_1'],
        ['flag_a', 'user_2'],
        ['flag_b', 'user_1'],
        ['flash_sale_kill_switch', 'user-beta-001'],
    ];

    // Determinism
    for (const [flag, user] of cases) {
        const h1 = hashBucket(flag, user);
        const h2 = hashBucket(flag, user);
        if (h1 !== h2) {
            console.error(`FAIL: hashBucket("${flag}", "${user}") non-deterministic: ${h1} vs ${h2}`);
            process.exit(1);
        }
        if (h1 < 0 || h1 >= 100) {
            console.error(`FAIL: hashBucket out of [0, 100) range: ${h1}`);
            process.exit(1);
        }
    }

    // Discrimination — different inputs shouldn't all collide
    const unique = new Set(cases.map(([f, u]) => hashBucket(f, u)));
    if (unique.size === 1) {
        console.error(`FAIL: all hashes collide — input not used`);
        process.exit(1);
    }

    console.log(`PASS: hash deterministic, in [0,100), discriminates inputs (${unique.size} unique)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
