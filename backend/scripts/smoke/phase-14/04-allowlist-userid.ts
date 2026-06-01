/**
 * Phase 14 Smoke 04 — User in allowedUserIds → true regardless of rollout %.
 */
import { evaluateFlag } from '../../../src/core/feature-flags/feature-flags.evaluator';
import type { FeatureFlag } from '../../../src/core/feature-flags/types';

const BASE: FeatureFlag = {
    id: '00000000-0000-0000-0000-000000000000',
    name: 'beta_feature',
    description: null,
    enabled: true,
    rolloutPercentage: 0, // explicitly 0% rollout
    allowedUserIds: ['user-beta-001', 'user-beta-002'],
    allowedRoles: [],
    clientVisible: false,
    killSwitch: false,
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: '00000000-0000-0000-0000-000000000000',
    updatedById: '00000000-0000-0000-0000-000000000000',
};

async function main() {
    if (!evaluateFlag(BASE, { userId: 'user-beta-001' })) {
        console.error('FAIL: allowlisted user got false');
        process.exit(1);
    }
    if (!evaluateFlag(BASE, { userId: 'user-beta-002' })) {
        console.error('FAIL: allowlisted user-2 got false');
        process.exit(1);
    }
    if (evaluateFlag(BASE, { userId: 'user-other' })) {
        console.error('FAIL: non-allowlisted user got true with 0% rollout');
        process.exit(1);
    }
    console.log('PASS: allowedUserIds bypass rollout %');
    process.exit(0);
}

main().catch((e) => {
    console.error('FAIL: uncaught', e);
    process.exit(1);
});
