import { SetMetadata } from '@nestjs/common';
import type { AppPermission } from '@flash-sale/shared-types';

export const REQUIRE_PERMISSIONS_KEY = 'require_permissions';

/**
 * Decorator: khai báo permission(s) cần thiết để truy cập endpoint.
 * Transport-agnostic — dùng được cho REST, GraphQL, gRPC.
 *
 * @example
 * @RequirePermissions('product:create')
 * @RequirePermissions('product:update', 'product:manage-sub')
 */
export const RequirePermissions = (...permissions: AppPermission[]) =>
    SetMetadata(REQUIRE_PERMISSIONS_KEY, permissions);
