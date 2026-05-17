// ============================================================================
// SearchDocument — shape of 1 row trong ES `products` alias.
//
// Mapping nguồn dữ liệu (strict, Phase 11.5):
//   - Toàn bộ field map từ ProductView (denormalized read-model). Phase 11.5
//     Track C đã backfill `slug`, `description`, `thumbnailUrl`, `soldCount`,
//     `skuAttributes`, `categoryPath` → không còn placeholder rỗng/Product fetch.
//   - Legacy data có thể NULL (Phase 5.6 product cũ chưa rebuild) → fallback
//     đầy đủ để giữ index mapping strict không reject doc.
//
// `status` enum: ES mapping accept keyword tự do, nhưng app code chỉ emit
// 'ACTIVE'/'INACTIVE' để filter dễ. ProductView.status (Int) 1→ACTIVE, 0→INACTIVE.
// `isDeleted` map từ ProductView.deleted (Int 0/1) → boolean.
// ============================================================================

export interface SearchDocument {
    productId: string;
    shopId: string;
    categoryId: string;
    categoryPath: string[];
    name: string;
    description: string;
    minPrice: number;
    maxPrice: number;
    avgRating: number;
    reviewCount: number;
    soldCount: number;
    status: 'ACTIVE' | 'INACTIVE';
    isFlashSale: boolean;
    isDeleted: boolean;
    thumbnailUrl: string;
    slug: string;
    skuAttributes: Array<{ key: string; value: string }>;
    createdAt: string;
    updatedAt: string;
}

// ProductView shape lấy từ Prisma (chỉ field cần cho indexing).
// Decimal sẽ là string ở runtime (Prisma serialize); accept cả number/string/bigint.
// Phase 11.5: bổ sung 6 denormalized fields (slug/description/thumbnailUrl/
// soldCount/skuAttributes/categoryPath) — tất cả nullable vì rows cũ chưa rebuild.
export interface ProductViewForIndex {
    id: string;
    shopId: string;
    categoryId: string | null;
    name: string;
    status: number;
    deleted: number;
    minPrice: unknown; // Prisma.Decimal | null
    maxPrice: unknown; // Prisma.Decimal | null
    avgRating: unknown; // Prisma.Decimal | null
    reviewCount: number;
    isFlashSale: boolean;
    slug: string | null;
    description: string | null;
    thumbnailUrl: string | null;
    soldCount: number;
    skuAttributes: unknown; // Prisma.JsonValue | null — shape {"Size":["S","M"],...}
    categoryPath: string[];
    createdAt: Date;
    updatedAt: Date;
}

function toNumber(value: unknown, fallback = 0): number {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'number') return value;
    // Prisma.Decimal có .toString(); string parse ok.
    const n = Number(typeof value === 'object' ? (value as { toString(): string }).toString() : value);
    return Number.isFinite(n) ? n : fallback;
}

/**
 * Flatten skuAttributes JSON (`{"Size":["S","M"],"Color":["Red"]}`) →
 * array `[{key:"Size",value:"S"}, ...]` cho ES nested mapping.
 *
 * Defensive: chấp nhận `null`, `{}`, hoặc shape lệch — trả `[]` thay vì throw.
 * Mapping strict yêu cầu array of objects, không phải object trực tiếp.
 */
function flattenSkuAttributes(raw: unknown): Array<{ key: string; value: string }> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const out: Array<{ key: string; value: string }> = [];
    for (const [key, values] of Object.entries(raw as Record<string, unknown>)) {
        if (!Array.isArray(values)) continue;
        for (const v of values) {
            if (typeof v === 'string') out.push({ key, value: v });
        }
    }
    return out;
}

export function toSearchDocument(view: ProductViewForIndex): SearchDocument {
    return {
        productId: view.id,
        shopId: view.shopId,
        // ES mapping yêu cầu keyword; '' fallback nếu null để không break strict.
        categoryId: view.categoryId ?? '',
        // Phase 11.5: ProductView denormalized ancestor UUIDs (root→leaf, exclusive
        // self). Legacy rows chưa rebuild → fallback [categoryId] để filter category
        // vẫn match self-level (cũ behaviour).
        categoryPath:
            view.categoryPath && view.categoryPath.length > 0
                ? view.categoryPath
                : view.categoryId
                  ? [view.categoryId]
                  : [],
        name: view.name,
        // Phase 11.5: description denormalized vào ProductView → bỏ fetch riêng từ
        // Product table. Fallback '' cho rows cũ.
        description: view.description ?? '',
        minPrice: toNumber(view.minPrice),
        maxPrice: toNumber(view.maxPrice),
        avgRating: toNumber(view.avgRating),
        reviewCount: view.reviewCount,
        soldCount: view.soldCount,
        status: view.status === 1 ? 'ACTIVE' : 'INACTIVE',
        isFlashSale: view.isFlashSale,
        isDeleted: view.deleted !== 0,
        thumbnailUrl: view.thumbnailUrl ?? '',
        // Slug fallback id cho rows legacy chưa có slug. /products/[id] FE route
        // catch cả UUID nên link vẫn hoạt động.
        slug: view.slug ?? view.id,
        skuAttributes: flattenSkuAttributes(view.skuAttributes),
        createdAt: view.createdAt.toISOString(),
        updatedAt: view.updatedAt.toISOString(),
    };
}
