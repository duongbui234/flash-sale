// ════════════════════════════════════════════════════════════
//  Permission Definitions — Single Source of Truth
// ════════════════════════════════════════════════════════════

// ── Types ──────────────────────────────────────────────────

export interface PermissionDef<K extends string> {
    key: K;
    description?: string;
}

// ── Generator ──────────────────────────────────────────────

/**
 * Generic <N> preserves literal type:
 * defineResource('product').READ.key → 'product:read' (literal)
 */
function defineResource<N extends string>(name: N) {
    return {
        READ: { key: `${name}:read` as `${N}:read` },
        CREATE: { key: `${name}:create` as `${N}:create` },
        UPDATE: { key: `${name}:update` as `${N}:update` },
        DELETE: { key: `${name}:delete` as `${N}:delete` },
    };
}

// ── Permission Definitions (Backend consumes) ──────────────

export const PERMISSION_DEFS = {
    PRODUCT: {
        ...defineResource('product'),
        MANAGE_SUB: {
            key: 'product:manage-sub',
            description: 'Manage sub-resources: attributes, skus',
        },
    },
    // Phase 5.7 — quản lý ảnh product (CRUD + set main). Gộp về 1 key MANAGE thay vì
    // chia CREATE/UPDATE/DELETE vì ownership đã enforce ở service layer; permission
    // chỉ cần phân biệt "có quyền sửa ảnh hay không" — SELLER có, USER thì không.
    PRODUCT_IMAGE: {
        MANAGE: {
            key: 'product:image:manage',
            description: 'Manage product images (add/set-main/delete)',
        },
    },
    ORDER: defineResource('order'),
    CART: defineResource('cart'),
    SHOP: defineResource('shop'),
    CATEGORY: defineResource('category'),
    SELLER_APPLICATION: defineResource('seller_application'),
    UPLOAD: {
        CREATE: {
            key: 'upload:create',
            description: 'Upload files (presigned URL)',
        },
    },
    PAYMENT: {
        READ: { key: 'payment:read', description: 'View payment details' },
        CREATE: { key: 'payment:create', description: 'Initiate payment for order group' },
        REFUND: {
            key: 'payment:refund',
            description: 'Trigger full refund (admin only)',
        },
        AUDIT: {
            key: 'payment:audit',
            description: 'Access raw VNPay request/response payloads (PII risk)',
        },
        // NB-047: quyền đọc payment của mọi người (admin), tách khỏi payment:read của người mua.
        // Đặt cuối khối: id DB cấp theo thứ tự upsert lúc boot, id các key cũ không đổi.
        READ_ALL: { key: 'payment:read-all', description: 'View all payments (admin)' },
    },
    REFUND: {
        MANAGE: {
            key: 'refund:manage',
            description: 'Manage buyer refund requests',
        },
    },
    FLASH_SALE: {
        ...defineResource('flash-sale'),
        SCHEDULE: {
            key: 'flash-sale:schedule',
            description: 'Schedule + cancel flash sale campaigns (admin lifecycle)',
        },
        RECONCILE: {
            key: 'flash-sale:reconcile',
            description: 'Manually trigger flash sale stock reconciliation',
        },
        JOIN: {
            key: 'flash-sale:join',
            description: 'Join flash sale virtual queue',
        },
        PURCHASE: {
            key: 'flash-sale:purchase',
            description: 'Place flash sale order during active campaign',
        },
    },
    NOTIFICATION: {
        READ: { key: 'notification:read', description: 'Read own notifications' },
        UPDATE: { key: 'notification:update', description: 'Mark own notifications as read' },
    },
    NOTIFICATION_PREFERENCE: {
        MANAGE: {
            key: 'notification_preference:manage',
            description: 'Manage own notification preferences (per channel/type)',
        },
    },
    PRODUCT_VIEW: {
        REBUILD: { key: 'product-view:rebuild', description: 'Admin rebuild ProductView row' },
    },
    // Phase 5.5 Slice 1 — Reviews CRUD (CREATE/READ_OWN/DELETE_OWN).
    // Slice 3 thêm REPORT (user-report) + MODERATE (admin queue + status transition).
    // Slice 4 thêm VOTE (toggle helpful). Slice 6 thêm UPDATE_OWN (edit window 24h, ≤3 lần).
    // Slice 7 thêm REPLY (seller reply, one-shot).
    // Phase 11 — Search & Discovery admin actions (reindex, alias swap, etc).
    // ADMIN gets it implicitly via ROLE_PERMISSIONS.ADMIN = '__ALL__'.
    SEARCH: {
        ADMIN: {
            key: 'search:admin',
            description: 'Admin search lifecycle: trigger reindex, alias swap, cleanup old indices',
        },
    },
    REVIEW: {
        CREATE: {
            key: 'review:create',
            description: 'Create a product review',
        },
        READ_OWN: {
            key: 'review:read:own',
            description: 'Read own reviews',
        },
        UPDATE_OWN: {
            key: 'review:update:own',
            description: 'Edit own review within window',
        },
        DELETE_OWN: {
            key: 'review:delete:own',
            description: 'Soft-delete own review',
        },
        REPORT: {
            key: 'review:report',
            description: 'Report another user review (auto-flag at threshold)',
        },
        MODERATE: {
            key: 'review:moderate',
            description: 'Admin moderation queue + PUBLISHED↔HIDDEN transitions',
        },
        VOTE: {
            key: 'review:vote',
            description: 'Toggle helpful vote on a review',
        },
        REPLY: {
            key: 'review:reply',
            description: 'Seller reply on a review (one-shot)',
        },
    },
    VOUCHER: {
        READ: {
            key: 'voucher:read',
            description: 'Browse active vouchers (Hub + shop page)',
        },
        CLAIM: {
            key: 'voucher:claim',
            description: 'Save (claim) voucher into wallet',
        },
        CREATE_PLATFORM: {
            key: 'voucher:create:platform',
            description: 'Create platform/shipping vouchers (admin)',
        },
        CREATE_SHOP: {
            key: 'voucher:create:shop',
            description: 'Create shop voucher (seller own shop)',
        },
        MANAGE_SHOP: {
            key: 'voucher:manage:shop',
            description: 'Edit/disable own shop voucher (ownership-checked)',
        },
        MANAGE_PLATFORM: {
            key: 'voucher:manage:platform',
            description: 'Edit/disable platform vouchers',
        },
        AUDIT: {
            key: 'voucher:audit',
            description: 'Voucher usage audit (admin only)',
        },
    },
    // Phase 14 — Feature Flag admin operations (ADMIN role only via __ALL__).
    FEATURE_FLAG: {
        MANAGE: {
            key: 'feature_flag:manage',
            description: 'CRUD feature flags (list/create/update/delete + audit history)',
        },
    },
    // Phase 16 — User PII anonymization (ADMIN-only).
    USER: {
        ANONYMIZE: {
            key: 'user:anonymize',
            description: 'Anonymize PII fields of a user (soft delete + scrub email/name/phone)',
        },
    },
} as const;

// ── Frontend-friendly constants (just the key strings) ─────

type ExtractKeys<T> = {
    [K in keyof T]: T[K] extends { key: infer V extends string } ? V : ExtractKeys<T[K]>;
};

function extractKeys<T extends Record<string, unknown>>(defs: T): ExtractKeys<T> {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(defs)) {
        if (typeof v === 'object' && v !== null && 'key' in v) {
            result[k] = (v as { key: string }).key;
        } else if (typeof v === 'object' && v !== null) {
            result[k] = extractKeys(v as Record<string, unknown>);
        }
    }
    return result as ExtractKeys<T>;
}

export const PERMISSIONS = extractKeys(PERMISSION_DEFS);
//  PERMISSIONS.PRODUCT.CREATE     → 'product:create'
//  PERMISSIONS.ORDER.READ         → 'order:read'
//  PERMISSIONS.PRODUCT.MANAGE_SUB → 'product:manage-sub'

// ── Role → Permission Mapping ──────────────────────────────

export const ROLE_PERMISSIONS = {
    ADMIN: '__ALL__' as const,
    SELLER: [
        PERMISSIONS.PRODUCT.READ,
        PERMISSIONS.PRODUCT.CREATE,
        PERMISSIONS.PRODUCT.UPDATE,
        PERMISSIONS.PRODUCT.DELETE,
        PERMISSIONS.PRODUCT.MANAGE_SUB,
        // Phase 5.7 — seller được phép quản lý ảnh product (ownership check ở service).
        PERMISSIONS.PRODUCT_IMAGE.MANAGE,
        PERMISSIONS.SHOP.READ,
        PERMISSIONS.SHOP.UPDATE,
        PERMISSIONS.UPLOAD.CREATE,
        PERMISSIONS.ORDER.UPDATE,
        PERMISSIONS.NOTIFICATION.READ,
        PERMISSIONS.NOTIFICATION.UPDATE,
        PERMISSIONS.NOTIFICATION_PREFERENCE.MANAGE,
        // Phase 5.5 Slice 7 — Seller-exclusive review action (reply 1-shot).
        // SELLER cũng cần `review:read:own` để list reviews thuộc shop của mình,
        // nhưng key đó được inherit qua ROLE_HIERARCHY['SELLER','USER'] → ko cần lặp ở đây.
        PERMISSIONS.REVIEW.REPLY,
        PERMISSIONS.VOUCHER.READ,
        PERMISSIONS.VOUCHER.CREATE_SHOP,
        PERMISSIONS.VOUCHER.MANAGE_SHOP,
    ] as const,
    USER: [
        PERMISSIONS.PRODUCT.READ,
        PERMISSIONS.CART.READ,
        PERMISSIONS.CART.CREATE,
        PERMISSIONS.CART.UPDATE,
        PERMISSIONS.CART.DELETE,
        PERMISSIONS.ORDER.READ,
        PERMISSIONS.ORDER.CREATE,
        // NB-048: người mua huỷ đơn, xác nhận đã nhận, yêu cầu hoàn; confirm/ship vẫn chỉ seller (kiểm ở controller).
        PERMISSIONS.ORDER.UPDATE,
        PERMISSIONS.PAYMENT.READ,
        PERMISSIONS.PAYMENT.CREATE,
        PERMISSIONS.FLASH_SALE.JOIN,
        PERMISSIONS.FLASH_SALE.PURCHASE,
        PERMISSIONS.NOTIFICATION.READ,
        PERMISSIONS.NOTIFICATION.UPDATE,
        PERMISSIONS.NOTIFICATION_PREFERENCE.MANAGE,
        // Phase 5.5 Slice 7 — Buyer review actions (đầy đủ CRUD + vote + report).
        // MODERATE bị tách riêng cho ADMIN (admin __ALL__ tự cover).
        // REPLY bị giới hạn SELLER (xem khối SELLER ở trên).
        PERMISSIONS.REVIEW.CREATE,
        PERMISSIONS.REVIEW.READ_OWN,
        PERMISSIONS.REVIEW.UPDATE_OWN,
        PERMISSIONS.REVIEW.DELETE_OWN,
        PERMISSIONS.REVIEW.VOTE,
        PERMISSIONS.REVIEW.REPORT,
        PERMISSIONS.VOUCHER.READ,
        PERMISSIONS.VOUCHER.CLAIM,
    ] as const,
};

// ── Role Hierarchy ─────────────────────────────────────────

export const ROLE_HIERARCHY: [string, string][] = [
    ['ADMIN', 'SELLER'],
    ['SELLER', 'USER'],
];

// ── AppPermission union type (pure type, no runtime) ───────

type CollectKeys<T> = T extends string
    ? T
    : T extends Record<string, unknown>
      ? { [K in keyof T]: CollectKeys<T[K]> }[keyof T]
      : never;

export type AppPermission = CollectKeys<typeof PERMISSIONS>;
// → 'product:read' | 'product:create' | 'product:update' | 'product:delete'
//   | 'product:manage-sub' | 'order:read' | 'order:create' | 'order:update'
//   | 'order:delete' | 'shop:read' | ... | 'upload:create'



