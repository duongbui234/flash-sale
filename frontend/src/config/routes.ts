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
    ORDERS: {
        LIST: '/orders',
        DETAIL: (id: string) => `/orders/${id}`,
    },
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
        ORDER_DETAIL: (id: string) => `/dashboard/orders/${id}`,
        REFUND_REQUESTS: '/dashboard/refund-requests',
        SHOP: '/dashboard/shop',
        SELLER_APPLICATIONS: '/dashboard/seller-applications',
        USERS: '/dashboard/users',
        FLASH_SALE: '/dashboard/flash-sale',
        FLASH_SALE_NEW: '/dashboard/flash-sale/new',
        FLASH_SALE_DETAIL: (id: string) => `/dashboard/flash-sale/${id}`,
        VOUCHERS: '/dashboard/vouchers',
        ADMIN_VOUCHERS: '/dashboard/admin/vouchers',
    },
    FLASH_SALE: {
        LIST: '/flash-sale',
        DETAIL: (slugOrId: string) => `/flash-sale/${slugOrId}`,
    },
    NOTIFICATIONS: '/notifications',
    SETTINGS: {
        NOTIFICATIONS: '/settings/notifications',
    },
    // Legacy — giữ tạm cho backward compat, sẽ xoá sau
    ADMIN: {
        PRODUCTS_NEW: '/admin/products/new',
    },
} as const;
