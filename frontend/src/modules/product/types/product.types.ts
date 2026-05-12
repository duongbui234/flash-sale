export interface ProductSku {
    id: string;
    sku: string;
    price: number;
    originalPrice: number;
    attributes: Record<string, string>;
    status: number;
    inventory: {
        totalStock: number;
        reservedStock: number;
        isFlashSale: boolean;
        flashSaleStock: number;
        flashSaleReserved: number;
        flashSaleSold: number;
    } | null;
}

export interface ProductAttribute {
    id: string;
    name: string;
    position: number;
    values: { id: string; value: string; position: number }[];
}

export interface Product {
    id: string;
    name: string;
    description: string | null;
    status: number;
    deleted: number;
    createdAt: string;
    updatedAt: string;
    attributes: ProductAttribute[];
    skus: ProductSku[];
    // Phase 5.5 — Hot rating fields denormalized lên Product (Slice 2).
    // Backend `findOnePublic` trả full scalar nên 3 field này tự động có,
    // optional ở type cho an toàn khi product cũ chưa được aggregate.
    avgRating?: string | number | null;
    reviewCount?: number;
    starDistribution?: Record<'1' | '2' | '3' | '4' | '5', number>;

    // Phase 5.6 — ProductView denormalized fields (list endpoint giờ đọc từ view).
    // Optional vì detail endpoint (cũ) hoặc product chưa aggregate có thể null.
    minPrice?: number | string | null;
    maxPrice?: number | string | null;
    totalStock?: number;
    skuCount?: number;
    isFlashSale?: boolean;
    flashSalePrice?: number | string | null;
    flashSaleStock?: number | null;
    shopName?: string;
}

export interface SkuFormData {
    frontendId: string; // ID tạm thời sinh bằng react-id (tránh lỗi key UI frontend)
    sku: string;
    price: string; // Dùng string để gõ text input dễ, không bị lỗi gõ chấm phân cách
    originalPrice: string;
    stock: string;
    attributes: Record<string, string>; // { "Màu": "Đỏ", "Size": "XL" }
}
export interface AttributeFormData {
    name: string; // "Màu"
    values: string[]; // ["Đỏ", "Xanh"]
}
export interface ProductFormData {
    name: string;
    description: string;
    attributes: AttributeFormData[];
    skus: SkuFormData[];

}