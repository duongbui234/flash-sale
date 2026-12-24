import { describe, it, expect } from '@jest/globals';
import { Reflector } from '@nestjs/core';
import { REQUIRE_PERMISSIONS_KEY } from '@modules/authz/decorators/check-policies.decorator';
import { canActivateAs } from '@modules/authz/testing/code-role-guard';
import { RefundController } from './refund.controller';

// Spec SP4b §5.7: buyer (USER) dùng được tạo và hủy yêu cầu hoàn tiền (cần order:update, NB-048).
describe('RefundController — quyền buyer', () => {
    it.each(['create', 'cancel'] as const)('USER qua PoliciesGuard ở %s', async (handler) => {
        await expect(canActivateAs(RefundController, handler, 'USER')).resolves.toBe(true);
    });

    // Guard test trên chỉ có nghĩa khi handler còn khai quyền: bỏ decorator thì test này đỏ.
    it.each(['create', 'cancel'] as const)('%s khai @RequirePermissions(order:update)', (handler) => {
        const perms = new Reflector().get<string[]>(REQUIRE_PERMISSIONS_KEY, RefundController.prototype[handler]);
        expect(perms).toEqual(['order:update']);
    });
});
