export const ROUTES = {
    HOME: '/',
    AUTH: {
        LOGIN: '/login',
        REGISTER: '/register',
    },
    PRODUCTS: {
        LIST: '/products',
        DETAIL: (id: string) => `/products/${id}`,
    },
    ADMIN: {
        PRODUCTS_NEW: '/admin/products/new',
    },
} as const;
