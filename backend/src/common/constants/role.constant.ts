export const Role = {
    USER: 'USER',
    ADMIN: 'ADMIN',
    SELLER: 'SELLER',
} as const;

export type RoleType = (typeof Role)[keyof typeof Role];
// RoleType = 'USER' | 'ADMIN' | 'SELLER'

export const isAdmin = (user: { role: string }) => user.role === Role.ADMIN;
export const isSeller = (user: { role: string }) => user.role === Role.SELLER;
