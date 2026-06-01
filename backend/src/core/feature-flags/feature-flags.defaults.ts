import type { FeatureFlagSeed } from './types';

/**
 * Config-as-code default flags.
 *
 * Boot upsert is idempotent: only inserts on first run; preserves admin
 * runtime changes to `enabled` / `rolloutPercentage` / allowlists.
 */
export const DEFAULT_FLAGS: ReadonlyArray<FeatureFlagSeed> = [
    {
        name: 'flash_sale_kill_switch',
        description: 'Kill switch — set enabled=false khi phát hiện oversell',
        enabled: true,
        rolloutPercentage: 100,
        killSwitch: true,
        clientVisible: false,
    },
    {
        name: 'new_search_algorithm',
        description: 'Elasticsearch v2 ranking (canary)',
        enabled: false,
        rolloutPercentage: 0,
        clientVisible: false,
    },
    {
        name: 'loyalty_program',
        description: 'Loyalty cho seller (role-gated)',
        enabled: true,
        rolloutPercentage: 0,
        allowedRoles: ['SELLER'],
        clientVisible: true,
    },
    {
        name: 'enable_review_images',
        description: 'Upload ảnh review (gradual rollout)',
        enabled: true,
        rolloutPercentage: 50,
        clientVisible: true,
    },
    {
        name: 'new_checkout_flow',
        description: 'A/B test checkout flow mới',
        enabled: true,
        rolloutPercentage: 50,
        clientVisible: true,
    },
];

/** Reserved system user UUID for automated audit entries (feature flag seed). */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';
