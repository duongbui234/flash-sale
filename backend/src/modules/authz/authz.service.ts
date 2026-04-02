import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { newEnforcer, Enforcer } from 'casbin';
import { join } from 'path';
import { PrismaService } from '@core/database/prisma.service';
import { CasbinPrismaAdapter } from '@core/authz/casbin-prisma.adapter';
import {
    ROLE_PERMISSIONS,
    ROLE_HIERARCHY,
    PERMISSION_DEFS,
    type PermissionDef,
} from '@flash-sale/shared-types';

@Injectable()
export class AuthzService implements OnModuleInit {
    private enforcer!: Enforcer;
    private readonly logger = new Logger(AuthzService.name);

    constructor(private readonly prisma: PrismaService) {}

    async onModuleInit(): Promise<void> {
        const adapter = new CasbinPrismaAdapter(this.prisma);
        const modelPath = join(process.cwd(), 'src/config/casbin-model.conf');

        this.enforcer = await newEnforcer(modelPath, adapter);
        await this.enforcer.loadPolicy();
        this.logger.log('Casbin enforcer initialized');

        // Seed default policies (chỉ thêm nếu chưa có)
        await this.seedDefaultPolicies();
    }

    /**
     * Seed Casbin policies FROM shared-types PERMISSION_DEFS
     * Source of truth: packages/shared-types/src/permissions.ts
     */
    private async seedDefaultPolicies(): Promise<void> {
        const existingPolicies = await this.enforcer.getPolicy();
        if (existingPolicies.length > 0) return; // Đã seed rồi

        // ADMIN — full quyền (wildcard)
        await this.enforcer.addPolicy('ADMIN', '/api/*', '.*');

        // SELLER + USER — seed từ ROLE_PERMISSIONS
        for (const [role, permDefs] of Object.entries(ROLE_PERMISSIONS)) {
            if (permDefs === '__ALL__') continue; // ADMIN handled above

            // Group policies by resource to merge actions: GET + POST → 'GET|POST'
            const resourceActions = new Map<string, Set<string>>();

            for (const def of permDefs as PermissionDef[]) {
                for (const policy of def.policies) {
                    const existing = resourceActions.get(policy.resource) || new Set<string>();
                    existing.add(policy.action);
                    resourceActions.set(policy.resource, existing);
                }
            }

            // Convert to Casbin format: ['SELLER', '/api/v1/products', 'GET|POST']
            const policies: string[][] = [];
            for (const [resource, actions] of resourceActions) {
                policies.push([role, resource, Array.from(actions).join('|')]);
            }

            if (policies.length > 0) {
                await this.enforcer.addPolicies(policies);
            }
        }

        // Role hierarchy
        await this.enforcer.addGroupingPolicies(ROLE_HIERARCHY);

        this.logger.log('Default policies seeded from shared-types');
    }

    /**
     * Convert Casbin policies → frontend-friendly permission strings
     * Uses PERMISSION_DEFS reverse lookup instead of string parsing
     */
    async getPermissionsForRole(role: string): Promise<string[]> {
        const policies = await this.enforcer.getImplicitPermissionsForUser(role);
        const permissions = new Set<string>();

        for (const [, resource, actions] of policies) {
            for (const action of actions.split('|')) {
                const permission = this.reverseLookupPermission(
                    resource,
                    action.trim(),
                );
                if (permission) permissions.add(permission);
            }
        }

        return Array.from(permissions);
    }

    /**
     * Reverse lookup: given (resource, action) find the permission key
     * from PERMISSION_DEFS instead of manual string parsing
     */
    private reverseLookupPermission(
        resource: string,
        httpMethod: string,
    ): string | null {
        for (const moduleDefs of Object.values(PERMISSION_DEFS)) {
            for (const def of Object.values(moduleDefs)) {
                const permDef = def as PermissionDef;
                if (!permDef.policies) continue;

                for (const policy of permDef.policies) {
                    if (policy.resource === resource && policy.action === httpMethod) {
                        return permDef.key;
                    }
                }
            }
        }

        // Wildcard admin fallback
        if (resource.includes('*')) return null;

        return null;
    }

    async enforce(sub: string, obj: string, act: string): Promise<boolean> {
        return this.enforcer.enforce(sub, obj, act);
    }

    async addPolicy(sub: string, obj: string, act: string): Promise<boolean> {
        return this.enforcer.addPolicy(sub, obj, act);
    }

    async removePolicy(sub: string, obj: string, act: string): Promise<boolean> {
        return this.enforcer.removePolicy(sub, obj, act);
    }

    async addRoleForUser(user: string, role: string): Promise<boolean> {
        return this.enforcer.addRoleForUser(user, role);
    }

    async getRolesForUser(user: string): Promise<string[]> {
        return this.enforcer.getRolesForUser(user);
    }

    async reloadPolicy(): Promise<void> {
        await this.enforcer.loadPolicy();
        this.logger.log('Casbin policies reloaded');
    }
}
