/**
 * Phase 14 Smoke 02 — 50% rollout distributes within ±5% over 10K users.
 * Pure evaluator test — no backend / Redis / PG needed.
 */
import { evaluateFlag } from '../../../src/core/feature-flags/feature-flags.evaluator';
import type { FeatureFlag } from '../../../src/core/feature-flags/types';

function fakeFlag(pct: number): FeatureFlag {
    return {
        id: '00000000-0000-0000-0000-000000000000',
        name: 'rollout_test',
        description: null,
        enabled: true,
        rolloutPercentage: pct,
        allowedUserIds: [],
        allowedRoles: [],
        clientVisible: false,
        killSwitch: false,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdById: '00000000-0000-0000-0000-000000000000',
        updatedById: '00000000-0000-0000-0000-000000000000',
    };
}

async function main() {
    const flag = fakeFlag(50);
    let enabled = 0;
    const N = 10_000;
    for (let i = 0; i < N; i++) {
        if (evaluateFlag(flag, { userId: `user-${i}` })) enabled++;
    }
    const pct = (enabled / N) * 100;
    if (pct < 45 || pct > 55) {
        console.error(`FAIL: 50% rollout produced ${pct.toFixed(1)}% (expected 45-55%)`);
        process.exit(1);
    }
    console.log(`PASS: 50% rollout → ${pct.toFixed(1)}% (within ±5%)`);
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
