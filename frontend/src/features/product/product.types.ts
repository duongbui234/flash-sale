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
