'use client';

import { useAuthStore } from '../stores/auth.store';
import type { AppPermission } from '@flash-sale/shared-types';

interface AuthorizedProps {
    permission: AppPermission;
    children: React.ReactNode;
    fallback?: React.ReactNode; // Optional: hiển thị khi không có quyền
}

/**
 * Render children chỉ khi user có permission tương ứng.
 * Dùng cho UI-level authorization (ẩn nút, ẩn menu).
 *
 * @example
 * <Authorized permission="product:create">
 *   <Link href="/admin/products/new">Tạo sản phẩm</Link>
 * </Authorized>
 */
export function Authorized({ permission, children, fallback = null }: AuthorizedProps) {
    const can = useAuthStore((s) => s.can);

    if (!can(permission)) return <>{fallback}</>;

    return <>{children}</>;
}
