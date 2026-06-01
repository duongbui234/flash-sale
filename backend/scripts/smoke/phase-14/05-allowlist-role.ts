/**
 * Phase 14 Smoke 05 — Role in allowedRoles → true regardless of rollout %.
 */
import { evaluateFlag } from '../../../src/core/feature-flags/feature-flags.evaluator';
import type { FeatureFlag } from '../../../src/core/feature-flags/types';

const BASE: FeatureFlag = {
    id: '00000000-0000-0000-0000-000000000000',
    name: 'loyalty_program',
    description: null,
    enabled: true,
    rolloutPercentage: 0,
    allowedUserIds: [],
    allowedRoles: ['SELLER'],
    clientVisible: true,
    killSwitch: false,
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: '00000000-0000-0000-0000-000000000000',
    updatedById: '00000000-0000-0000-0000-000000000000',
};

async function main() {
    if (!evaluateFlag(BASE, { userId: 'user-1', role: 'SELLER' })) {
        console.error('FAIL: SELLER role rejected');
        process.exit(1);
    }
    if (evaluateFlag(BASE, { userId: 'user-1', role: 'USER' })) {
        console.error('FAIL: USER role got true with 0% rollout + no allowlist');
        process.exit(1);
    }
    console.log('PASS: allowedRoles gate works (SELLER allowed, USER denied)');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
