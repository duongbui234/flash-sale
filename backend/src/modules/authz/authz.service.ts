import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { Role } from 'src/generated/prisma/enums';
import { PERMISSION_DEFS, ROLE_PERMISSIONS, ROLE_HIERARCHY, type AppPermission } from '@flash-sale/shared-types';

const CACHE_PREFIX = 'perms';
const CACHE_TTL = 60 * 60; // 1 hour

@Injectable()
export class AuthzService implements OnModuleInit {
    private readonly logger = new Logger(AuthzService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly redis: RedisService,
    ) {}

    async onModuleInit(): Promise<void> {
        await this.syncPermissions();
        await this.syncAllRolePermissions();
        this.logger.log('Authorization initialized (DB + Redis)');
    }

    // ── Public API (Guard + Auth Service gọi) ──────────────

    /**
     * Check: does this role have this permission?
     * O(1) Redis SISMEMBER — no DB query at enforce time
     */
    async enforcePermission(role: string, permission: AppPermission): Promise<boolean> {
        const redis = this.redis.getClient();
        const cacheKey = `${CACHE_PREFIX}:${role}`;

        // Check cache
        const exists = await redis.sismember(cacheKey, permission);
        if (exists === 1) return true;

        // Cache miss — load from DB, might be new assignment
        await this.cacheRolePermissions(role);
        return (await redis.sismember(cacheKey, permission)) === 1;
    }

    /**
     * Get all permission keys for a role (including inherited via hierarchy)
     */
    async getPermissionsForRole(role: string): Promise<string[]> {
        const redis = this.redis.getClient();
        const cacheKey = `${CACHE_PREFIX}:${role}`;

        let perms = await redis.smembers(cacheKey);
        if (perms.length === 0) {
            await this.cacheRolePermissions(role);
            perms = await redis.smembers(cacheKey);
        }
        return perms;
    }

    /**
     * Invalidate cache when admin changes role permissions
     * Call this from Admin API after updating role_permissions table
     */
    async invalidateCache(role: string): Promise<void> {
        const redis = this.redis.getClient();
        // Role này + mọi role kế thừa nó theo cả chuỗi (sửa USER → xóa cả SELLER và ADMIN),
        // vì cache của role cha chứa cả quyền của các role con.
        const roles = [role, ...this.getInheritingRoles(role)];
        await redis.del(...roles.map((r) => `${CACHE_PREFIX}:${r}`));
        this.logger.log(`Cache invalidated for role(s): ${roles.join(', ')}`);
    }

    // ── Sync (onModuleInit) ───────────────────────────────

    /**
     * Sync PERMISSION_DEFS → DB permissions table
     * Ensures every key in code exists in DB
     */
    private async syncPermissions(): Promise<void> {
        const allKeys = this.collectAllKeys(PERMISSION_DEFS);

        for (const key of allKeys) {
            await this.prisma.permission.upsert({
                where: { key },
                create: { key },
                update: {},
            });
        }

        this.logger.log(`Permissions synced to DB (${allKeys.length} keys)`);
    }

    /**
     * Diff-Sync: ROLE_PERMISSIONS (code) vs role_permissions (DB)
     *
     * Terraform-style reconciliation:
     *   Desired State (code) ←→ Current State (DB)
     *   Missing in DB → INSERT
     *
     * WHY not "seed once + skip"?
     *   - Khi dev thêm resource mới (VD: SELLER_APPLICATION), tất cả roles
     *     cần được gán quyền mới mà không cần xóa DB seed lại.
     *   - Khi thay đổi ROLE_PERMISSIONS (thêm quyền cho USER/SELLER),
     *     DB tự sync mà không cần migration thủ công.
     *
     * TODO: [🚀 STAGE 2 - PRODUCTION HARDENING]
     * Chỗ này KHẮC CỐT GHI TÂM phải wrap lại bằng Redis Lock (Distributed Lock) hoặc đẩy
     * thành k8s initContainer / Prisma migration. Tới lúc chạy PM2 Cluster hoặc Multi-Pods
     * 10 con instance boot lên cùng lúc đâm đầu vào hàm này là banh connection DB đấy!
     */
    private async syncAllRolePermissions(): Promise<void> {
        // Build a lookup: permission key → permission ID
        const allDbPerms = await this.prisma.permission.findMany();
        const keyToId = new Map(allDbPerms.map((p: { key: string; id: number }) => [p.key, p.id]));

        let totalInserted = 0;

        for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
            // Desired permission keys for this role
            let desiredKeys: string[];
            if (permissions === '__ALL__') {
                desiredKeys = allDbPerms.map((p: { key: string }) => p.key);
            } else {
                desiredKeys = [...permissions];
            }

            // Current permission IDs in DB for this role
            const currentDbEntries = await this.prisma.rolePermission.findMany({
                where: { role: role as Role },
            });
            const currentPermIds = new Set(currentDbEntries.map((rp: { permissionId: number }) => rp.permissionId));

            // Diff: find missing
            const toInsert = desiredKeys
                .map((key) => keyToId.get(key))
                .filter((id): id is number => id !== undefined && !currentPermIds.has(id));

            if (toInsert.length > 0) {
                await this.prisma.rolePermission.createMany({
                    data: toInsert.map((permissionId) => ({
                        role: role as Role,
                        permissionId,
                    })),
                    skipDuplicates: true,
                });
                totalInserted += toInsert.length;

                const insertedKeys = toInsert
                    .map((id) => allDbPerms.find((p) => p.id === id))
                    .filter((p) => p !== undefined)
                    .map((p) => p.key);
                this.logger.warn(`[${role}] +${toInsert.length} permissions: ${insertedKeys.join(', ')}`);
            }
        }

        if (totalInserted > 0) {
            this.logger.warn(`Diff-sync complete: ${totalInserted} new role-permission(s) inserted`);
        }

        await this.warmCache();
    }

    // ── Cache helpers ──────────────────────────────────────

    /**
     * Load permissions for a specific role from DB → Redis Set
     * Includes inherited permissions via ROLE_HIERARCHY
     */
    private async cacheRolePermissions(role: string): Promise<void> {
        const redis = this.redis.getClient();
        const cacheKey = `${CACHE_PREFIX}:${role}`;

        // Direct permissions
        const directPerms = await this.prisma.rolePermission.findMany({
            where: { role: role as Role },
            include: { permission: true },
        });

        const allKeys = new Set(directPerms.map((rp: { permission: { key: string } }) => rp.permission.key));

        // Inherited permissions via hierarchy (e.g. ADMIN inherits SELLER → USER)
        const childRoles = this.getInheritedRoles(role);
        for (const childRole of childRoles) {
            const childPerms = await this.prisma.rolePermission.findMany({
                where: { role: childRole as Role },
                include: { permission: true },
            });
            for (const rp of childPerms as { permission: { key: string } }[]) {
                allKeys.add(rp.permission.key);
            }
        }

        if (allKeys.size > 0) {
            const keysArray = Array.from(allKeys);
            await redis.del(cacheKey);
            await redis.sadd(cacheKey, ...keysArray);
            await redis.expire(cacheKey, CACHE_TTL);
        }
    }

    /**
     * Warm cache for all roles at startup
     */
    private async warmCache(): Promise<void> {
        const roles = ['ADMIN', 'SELLER', 'USER'];
        for (const role of roles) {
            await this.cacheRolePermissions(role);
        }
        this.logger.log('Role permissions cached to Redis');
    }

    // ── Utilities ──────────────────────────────────────────

    /**
     * Get all child roles via ROLE_HIERARCHY
     * ADMIN → [SELLER, USER], SELLER → [USER], USER → []
     */
    private getInheritedRoles(role: string): string[] {
        const inherited: string[] = [];
        const queue = [role];

        while (queue.length > 0) {
            const current = queue.shift()!;
            for (const [parent, child] of ROLE_HIERARCHY) {
                if (parent === current && !inherited.includes(child)) {
                    inherited.push(child);
                    queue.push(child);
                }
            }
        }

        return inherited;
    }

    /**
     * Get all roles that inherit this role via ROLE_HIERARCHY (ngược chiều getInheritedRoles)
     * USER → [SELLER, ADMIN], SELLER → [ADMIN], ADMIN → []
     */
    private getInheritingRoles(role: string): string[] {
        const inheriting: string[] = [];
        const queue = [role];

        while (queue.length > 0) {
            const current = queue.shift()!;
            for (const [parent, child] of ROLE_HIERARCHY) {
                if (child === current && parent !== role && !inheriting.includes(parent)) {
                    inheriting.push(parent);
                    queue.push(parent);
                }
            }
        }

        return inheriting;
    }

    /**
     * Recursively collect all permission keys from PERMISSION_DEFS
     */
    private collectAllKeys(obj: unknown): string[] {
        const keys: string[] = [];
        if (typeof obj === 'object' && obj !== null) {
            for (const v of Object.values(obj)) {
                if (typeof v === 'object' && v !== null && 'key' in v) {
                    keys.push((v as { key: string }).key);
                } else {
                    keys.push(...this.collectAllKeys(v));
                }
            }
        }
        return keys;
    }
}
