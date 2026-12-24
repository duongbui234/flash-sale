// Chỉ dùng trong spec: PoliciesGuard thật, quyền mỗi role lấy từ ROLE_PERMISSIONS + ROLE_HIERARCHY
// của shared-types (cùng dữ liệu AuthzService đồng bộ vào DB lúc boot), để test route nào role nào qua.
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS, ROLE_HIERARCHY, ROLE_PERMISSIONS, type AppPermission } from '@flash-sale/shared-types';
import { AuthzService } from '../authz.service';
import { PoliciesGuard } from '../guards/policies.guard';

function allPermissionKeys(node: unknown): string[] {
    if (typeof node === 'string') return [node];
    if (typeof node === 'object' && node !== null) return Object.values(node).flatMap(allPermissionKeys);
    return [];
}

export function permissionsOfRole(role: string): Set<string> {
    const keys = new Set<string>();
    const queue = [role];
    const seen = new Set<string>();
    while (queue.length > 0) {
        const current = queue.shift()!;
        if (seen.has(current)) continue;
        seen.add(current);
        const direct = (ROLE_PERMISSIONS as Record<string, readonly string[] | '__ALL__'>)[current];
        if (direct === '__ALL__') allPermissionKeys(PERMISSIONS).forEach((k) => keys.add(k));
        else direct?.forEach((k) => keys.add(k));
        for (const [parent, child] of ROLE_HIERARCHY) if (parent === current) queue.push(child);
    }
    return keys;
}

export function codeRoleGuard(): PoliciesGuard {
    const authz = {
        enforcePermission: (role: string, permission: AppPermission) =>
            Promise.resolve(permissionsOfRole(role).has(permission)),
    } as unknown as AuthzService;
    return new PoliciesGuard(new Reflector(), authz);
}

/** Chạy PoliciesGuard cho một handler của controller với user có role cho trước. */
export function canActivateAs(
    controllerClass: new (...args: never[]) => object,
    handlerName: string,
    role: string,
): Promise<boolean> {
    const handler = (controllerClass.prototype as Record<string, unknown>)[handlerName];
    const ctx = {
        getHandler: () => handler,
        getClass: () => controllerClass,
        switchToHttp: () => ({ getRequest: () => ({ user: { id: `${role.toLowerCase()}-1`, role } }) }),
    } as unknown as ExecutionContext;
    return codeRoleGuard().canActivate(ctx);
}
