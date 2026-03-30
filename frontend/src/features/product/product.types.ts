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
}

export interface ProductListResponse {
    data: Product[];
    total: number;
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