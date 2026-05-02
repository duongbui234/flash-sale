// Khớp với shape trả về từ BE CartService.getCartSummary

export interface CartItem {
    id: string;
    skuId: string;
    quantity: number;
    price: string; // Decimal trả về dạng string
    lineTotal: string;
    isSelected: boolean;
    version: number; // Optimistic lock version
    productImg: string | null;
    skuInfo: Record<string, unknown> | null; // Thuộc tính SKU (color, size, ...)
}

export interface CartShop {
    shopId: string;
    shopName: string;
    items: CartItem[];
}

export interface Cart {
    cartId: string;
    status: 'ACTIVE' | 'CHECKOUT' | 'COMPLETED' | 'ABANDONED';
    shops: CartShop[];
}

// Validation response từ /cart/validation
export type ValidationSeverity = 'BLOCKING' | 'WARNING';

export interface ValidationIssue {
    itemId: string;
    skuId: string;
    severity: ValidationSeverity;
    kind:
        | 'OUT_OF_STOCK'
        | 'PRICE_CHANGED'
        | 'SKU_INACTIVE'
        | 'PRODUCT_DELETED'
        | 'SHOP_INACTIVE'
        | 'PRODUCT_INACTIVE'
        | 'INSUFFICIENT_STOCK';
    message: string;
    latestPrice?: string;
}

export interface CartValidation {
    ok: boolean;
    blocking: ValidationIssue[];
    warnings: ValidationIssue[];
}

// Mutation inputs
export interface AddCartItemInput {
    skuId: string;
    quantity: number;
}

export interface UpdateCartItemInput {
    itemId: string;
    quantity: number;
    expectedVersion: number;
}

export interface ToggleSelectInput {
    itemId: string;
    isSelected: boolean;
    expectedVersion: number;
}
