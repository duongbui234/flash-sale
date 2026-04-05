import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { PrismaService } from '@core/database/prisma.service';
import { RedisService } from '@core/cache/redis.service';
import { Role } from 'src/generated/prisma/enums';
import {
    PERMISSION_DEFS,
    ROLE_PERMISSIONS,
    ROLE_HIERARCHY,
    type AppPermission,
} from '@flash-sale/shared-types';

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
        await this.seedRolePermissions();
        this.logger.log('Authorization initialized (DB + Redis)');
    }

    // ── Public API (Guard + Auth Service gọi) ──────────────

    /**
     * Check: does this role have this permission?
     * O(1) Redis SISMEMBER — no DB query at enforce time
     */
    async enforcePermission(subject: string, permission: AppPermission): Promise<boolean> {
        const redis = this.redis.getClient();
        const cacheKey = `${CACHE_PREFIX}:${subject}`;

        // Check cache
        const exists = await redis.sismember(cacheKey, permission);
        if (exists === 1) return true;

        // Cache miss — load from DB, might be new assignment
        await this.cacheRolePermissions(subject);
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
        await redis.del(`${CACHE_PREFIX}:${role}`);

        // Also invalidate parent roles (hierarchy)
        for (const [parent, child] of ROLE_HIERARCHY) {
            if (child === role) {
                await redis.del(`${CACHE_PREFIX}:${parent}`);
            }
        }
        this.logger.log(`Cache invalidated for role: ${role}`);
    }

    // ── Seeding (onModuleInit) ─────────────────────────────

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
     * Seed ROLE_PERMISSIONS → DB role_permissions table (only if empty)
     * Then cache all roles to Redis
     */
    private async seedRolePermissions(): Promise<void> {
        const existingCount = await this.prisma.rolePermission.count();
        if (existingCount > 0) {
            // Already seeded — just warm cache
            await this.warmCache();
            return;
        }

        for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
            if (permissions === '__ALL__') {
                // ADMIN gets all permissions
                const allPerms = await this.prisma.permission.findMany();
                const data = allPerms.map((p: { id: string }) => ({
                    role: role as Role,
                    permissionId: p.id,
                }));
                await this.prisma.rolePermission.createMany({ data });
            } else {
                const permRecords = await this.prisma.permission.findMany({
                    where: { key: { in: [...permissions] } },
                });
                const data = permRecords.map((p: { id: string }) => ({
                    role: role as Role,
                    permissionId: p.id,
                }));
                await this.prisma.rolePermission.createMany({ data });
            }
        }

        this.logger.log('Role permissions seeded to DB');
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
