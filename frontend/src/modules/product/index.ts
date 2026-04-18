// 🔑 Product Module — Public API
export { productService } from './services/product.service';
export { useProductsQuery, useProductDetailQuery, productKeys } from './hooks/useProductsQuery';
export { ProductForm } from './components/ProductForm';
export { default as ProductCard } from './components/ProductCard';
export { default as VariantSelector } from './components/VariantSelector';
export type {
    Product,
    ProductSku,
    ProductAttribute,
    ProductListResponse,
    ProductFormData,
    AttributeFormData,
    SkuFormData,
} from './types/product.types';
