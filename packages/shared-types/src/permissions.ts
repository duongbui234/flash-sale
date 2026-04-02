// ════════════════════════════════════════════════════════════
//  Permission Definitions — Single Source of Truth
//  Backend dùng PERMISSION_DEFS (seed Casbin)
//  Frontend dùng PERMISSIONS (UI authorization)
// ════════════════════════════════════════════════════════════

// ── Types ──────────────────────────────────────────────────

export interface PolicyRule {
    resource: string;
    action: string; // HTTP method: GET, POST, PUT, PATCH, DELETE
}

export interface PermissionDef {
    key: string; // Frontend permission string, e.g. 'product:create'
    policies: PolicyRule[];
}

type CrudPermissions = {
    READ: PermissionDef;
    CREATE: PermissionDef;
    UPDATE: PermissionDef;
    DELETE: PermissionDef;
};

// ── Generator ──────────────────────────────────────────────

/**
 * Convention over Configuration:
 * 1 dòng defineResource() = tự sinh 4 permissions (READ/CREATE/UPDATE/DELETE)
 * với đầy đủ Casbin policies (resource path + HTTP methods)
 *
 * @param name   - Resource name (singular), e.g. 'product', 'order'
 * @param apiPath - API prefix, e.g. '/api/v1/products'
 */
function defineResource(name: string, apiPath: string): CrudPermissions {
    return {
        READ: {
            key: `${name}:read`,
            policies: [
                { resource: apiPath, action: 'GET' },
                { resource: `${apiPath}/:id`, action: 'GET' },
            ],
        },
        CREATE: {
            key: `${name}:create`,
            policies: [
                { resource: apiPath, action: 'POST' },
            ],
        },
        UPDATE: {
            key: `${name}:update`,
            policies: [
                { resource: `${apiPath}/:id`, action: 'PUT' },
                { resource: `${apiPath}/:id`, action: 'PATCH' },
            ],
        },
        DELETE: {
            key: `${name}:delete`,
            policies: [
                { resource: `${apiPath}/:id`, action: 'DELETE' },
            ],
        },
    };
}

// ── Permission Definitions (Backend consumes) ──────────────

export const PERMISSION_DEFS = {
    PRODUCT: {
        ...defineResource('product', '/api/v1/products'),
        // Custom: sub-resources (attributes, skus) fall under product's CREATE
        MANAGE_SUB: {
            key: 'product:create',
            policies: [
                { resource: '/api/v1/products/:id', action: 'POST' }, // add attributes, skus
            ],
        } satisfies PermissionDef,
    },
    ORDER: defineResource('order', '/api/v1/orders'),
    SHOP: defineResource('shop', '/api/v1/shops'),
    UPLOAD: {
        CREATE: {
            key: 'upload:create',
            policies: [
                { resource: '/api/v1/upload/*', action: 'POST' },
            ],
        } satisfies PermissionDef,
    },
} as const;

// ── Role → Permission Mapping (Backend consumes for seeding) ──

export const ROLE_PERMISSIONS = {
    ADMIN: '__ALL__' as const, // Full access, không cần list cụ thể
    SELLER: [
        PERMISSION_DEFS.PRODUCT.READ,
        PERMISSION_DEFS.PRODUCT.CREATE,
        PERMISSION_DEFS.PRODUCT.UPDATE,
        PERMISSION_DEFS.PRODUCT.DELETE,
        PERMISSION_DEFS.PRODUCT.MANAGE_SUB,
        PERMISSION_DEFS.SHOP.READ,
        PERMISSION_DEFS.SHOP.UPDATE,
        PERMISSION_DEFS.UPLOAD.CREATE,
    ],
    USER: [
        PERMISSION_DEFS.PRODUCT.READ,
        PERMISSION_DEFS.ORDER.READ,
        PERMISSION_DEFS.ORDER.CREATE,
    ],
};

// ── Role Hierarchy ──

export const ROLE_HIERARCHY: [string, string][] = [
    ['ADMIN', 'SELLER'],
    ['SELLER', 'USER'],
];

// ── Frontend-friendly constants (just the key strings) ─────

type ExtractKeys<T> = {
    [K in keyof T]: T[K] extends { key: string } ? T[K]['key'] : ExtractKeys<T[K]>;
};

function extractKeys<T extends Record<string, unknown>>(defs: T): ExtractKeys<T> {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(defs)) {
        if (typeof v === 'object' && v !== null && 'key' in v) {
            result[k] = (v as PermissionDef).key;
        } else if (typeof v === 'object' && v !== null) {
            result[k] = extractKeys(v as Record<string, unknown>);
        }
    }
    return result as ExtractKeys<T>;
}

/**
 * Frontend dùng object này:
 *   PERMISSIONS.PRODUCT.CREATE → 'product:create'
 *   PERMISSIONS.ORDER.READ    → 'order:read'
 */
export const PERMISSIONS = extractKeys(PERMISSION_DEFS);

// ── AppPermission union type ───────────────────────────────

function collectKeys(obj: unknown): string[] {
    const keys: string[] = [];
    if (typeof obj === 'string') return [obj];
    if (typeof obj === 'object' && obj !== null) {
        for (const v of Object.values(obj)) {
            keys.push(...collectKeys(v));
        }
    }
    return keys;
}

const ALL_PERMISSION_KEYS = collectKeys(PERMISSIONS) as string[];
export type AppPermission = (typeof ALL_PERMISSION_KEYS)[number];
