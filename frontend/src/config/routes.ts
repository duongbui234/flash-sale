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
    CART: '/cart',
    CHECKOUT: {
        HOME: '/checkout',
    },
    PAYMENT: {
        MOCK_PENDING: (paymentId: string) => `/payment/mock-pending?paymentId=${paymentId}`,
        RESULT: '/payment/result',
    },
    ORDER: {
        SUCCESS: (groupId: string) => `/order-success/${groupId}`,
        FAIL: (groupId: string) => `/order-fail/${groupId}`,
    },
    DASHBOARD: {
        HOME: '/dashboard/products',
        PRODUCTS: '/dashboard/products',
        PRODUCTS_NEW: '/dashboard/products/new',
        ORDERS: '/dashboard/orders',
        SHOP: '/dashboard/shop',
        SELLER_APPLICATIONS: '/dashboard/seller-applications',
        USERS: '/dashboard/users',
    },
    // Legacy — giữ tạm cho backward compat, sẽ xoá sau
    ADMIN: {
        PRODUCTS_NEW: '/admin/products/new',
    },
} as const;

