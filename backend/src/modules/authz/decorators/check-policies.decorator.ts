import { SetMetadata } from '@nestjs/common';

export const CHECK_POLICIES_KEY = 'check_policies';

export interface PolicyRule {
    resource: string; // 'product', 'order', 'shop'
    action: string; // 'create', 'read', 'update', 'delete'
}

export const CheckPolicies = (...rules: PolicyRule[]) => SetMetadata(CHECK_POLICIES_KEY, rules);
