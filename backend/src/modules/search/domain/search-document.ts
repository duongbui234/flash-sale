// ============================================================================
// SearchDocument — shape of 1 row trong ES `products` alias.
//
// Mapping nguồn dữ liệu (strict):
//   - Phần lớn field map từ ProductView (read-model Phase 5.6).
//   - `description` không có trong ProductView → caller fetch từ bảng products.
//   - `slug`, `thumbnailUrl`, `skuAttributes`, `soldCount`: chưa có trong domain
//     hiện tại — placeholder (default rỗng) để giữ index mapping strict ổn.
//     Future enhancement: thêm column vào ProductView hoặc denormalize từ SKU/file.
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
    createdAt: Date;
    updatedAt: Date;
}

// Extra fields kéo từ Product table — caller responsibility join.
export interface ProductExtrasForIndex {
    description: string | null;
}

function toNumber(value: unknown, fallback = 0): number {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'number') return value;
    // Prisma.Decimal có .toString(); string parse ok.
    const n = Number(typeof value === 'object' ? (value as { toString(): string }).toString() : value);
    return Number.isFinite(n) ? n : fallback;
}

export function toSearchDocument(view: ProductViewForIndex, extras?: ProductExtrasForIndex): SearchDocument {
    return {
        productId: view.id,
        shopId: view.shopId,
        // ES mapping yêu cầu keyword; placeholder rỗng nếu null để không break strict mapping.
        categoryId: view.categoryId ?? '',
        // Future: ancestor path từ category closure table. Hiện chỉ self.
        categoryPath: view.categoryId ? [view.categoryId] : [],
        name: view.name,
        description: extras?.description ?? '',
        minPrice: toNumber(view.minPrice),
        maxPrice: toNumber(view.maxPrice),
        avgRating: toNumber(view.avgRating),
        reviewCount: view.reviewCount,
        // ProductView chưa track soldCount → default 0 (Phase tương lai bổ sung).
        soldCount: 0,
        status: view.status === 1 ? 'ACTIVE' : 'INACTIVE',
        isFlashSale: view.isFlashSale,
        isDeleted: view.deleted !== 0,
        // Chưa có trong domain — placeholder rỗng. Index mapping cho phép keyword empty.
        thumbnailUrl: '',
        slug: view.id, // fallback: dùng id làm slug tới khi có column riêng
        skuAttributes: [],
        createdAt: view.createdAt.toISOString(),
        updatedAt: view.updatedAt.toISOString(),
    };
}
