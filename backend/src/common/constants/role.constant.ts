export const Role = {
    USER: 'USER',
    ADMIN: 'ADMIN',
} as const;

export type RoleType = (typeof Role)[keyof typeof Role];
// RoleType = 'USER' | 'ADMIN'

export const isAdmin = (user: { role: string }) => user.role === Role.ADMIN;
