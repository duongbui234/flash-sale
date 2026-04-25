/** View model cho 1 cart item (trả cho FE, ẩn version nếu cần tiết lộ version-aware UI) */
export interface CartItemView {
    id: string;
    skuId: string;
    quantity: number;
    price: string; // Decimal-as-string, FE parse nếu cần compute
    lineTotal: string; // price * quantity, tính sẵn BE
    isSelected: boolean;
    version: number; // FE phải gửi lại expectedVersion khi update/toggle
    productImg: string | null;
    skuInfo: unknown; // JSON attrs ({ size: M, color: red })
}

export interface CartShopGroup {
    shopId: string;
    shopName: string | null;
    items: CartItemView[];
    subtotal: string;
    selectedSubtotal: string;
    selectedItemCount: number;
}

export interface CartSummary {
    cartId: string;
    status: 'ACTIVE' | 'CONVERTED' | 'CHECKOUT' | 'ABANDONED';
    shops: CartShopGroup[];
    /** Tổng tất cả item (cả isSelected=false) */
    totalItemCount: number;
    /** Tổng item được chọn — dùng để hiển thị "5/10 sản phẩm được chọn" */
    selectedItemCount: number;
    /** Subtotal của các item được chọn — số hiển thị nổi bật ở footer */
    selectedSubtotal: string;
    updatedAt: string; // ISO
}
