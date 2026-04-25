import { CartErrorCode } from 'src/shared/constants/cart.constant';

/** Severity mức độ của validation issue */
export type IssueSeverity = 'BLOCKING' | 'WARNING';

/** Các loại vấn đề. Union rõ để FE switch-case. */
export type CartValidationIssueKind =
    | 'SKU_INACTIVE'
    | 'PRODUCT_DELETED'
    | 'SHOP_INACTIVE'
    | 'OUT_OF_STOCK'
    | 'QUANTITY_EXCEEDS_STOCK'
    | 'PRICE_INCREASED'
    | 'PRICE_DECREASED';

/** Một vấn đề phát hiện khi validate cart */
export interface ValidationIssue {
    itemId: string;
    skuId: string;
    kind: CartValidationIssueKind;
    severity: IssueSeverity;
    message: string;
    /** Dữ liệu bổ sung tuỳ kind — ví dụ giá cũ/mới */
    details?: Record<string, string | number | boolean>;
}

export interface ValidationResult {
    /** true nếu không có issue BLOCKING, cho phép sang checkout */
    ok: boolean;
    blocking: ValidationIssue[];
    warnings: ValidationIssue[];
    /** Map itemId -> giá mới nhất (Decimal-as-string) để FE refresh UI */
    latestPrices: Record<string, string>;
}

/** Re-export error code để controller tạo exception type-safe */
export type { CartErrorCode };
