// Entity types
export const FILE_TYPE = {
    PRODUCT_IMAGE: 1,
    USER_AVATAR: 2,
    SHOP_LOGO: 3,
    PRODUCT_VIDEO: 4,
    DOCUMENT: 5,
    CAMPAIGN_BANNER: 6,
    SKU_IMAGE: 7,
} as const;

export type FileType = (typeof FILE_TYPE)[keyof typeof FILE_TYPE];

// Validation rules per file type
export const FILE_RULES: Record<FileType, { maxSize: number; allowedMimes: string[] }> = {
    [FILE_TYPE.PRODUCT_IMAGE]: {
        maxSize: 2 * 1024 * 1024, // 2MB
        allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
    },
    [FILE_TYPE.USER_AVATAR]: {
        maxSize: 1 * 1024 * 1024, // 1MB
        allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
    },
    [FILE_TYPE.SHOP_LOGO]: {
        maxSize: 1 * 1024 * 1024,
        allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
    },
    [FILE_TYPE.PRODUCT_VIDEO]: {
        maxSize: 30 * 1024 * 1024, // 30MB
        allowedMimes: ['video/mp4', 'video/webm'],
    },
    [FILE_TYPE.DOCUMENT]: {
        maxSize: 10 * 1024 * 1024, // 10MB
        allowedMimes: ['application/pdf'],
    },
    [FILE_TYPE.CAMPAIGN_BANNER]: {
        maxSize: 5 * 1024 * 1024, // 5MB
        allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
    },
    [FILE_TYPE.SKU_IMAGE]: {
        maxSize: 2 * 1024 * 1024, // 2MB
        allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
    },
};

// Presigned URL TTL
export const PRESIGNED_URL_EXPIRY = 5 * 60; // 5 phút (giây)
