import type { AppPermission } from '@flash-sale/shared-types';
import type { IconType } from 'react-icons';
import {
    HiOutlineCube,
    HiOutlinePlusCircle,
    HiOutlineClipboardList,
    HiOutlineReceiptRefund,
    HiOutlineOfficeBuilding,
    HiOutlineDocumentText,
    HiOutlineUserGroup,
    HiOutlineLightningBolt,
    HiOutlineTicket,
} from 'react-icons/hi';

export interface SidebarItem {
    label: string;
    href: string;
    icon: IconType;
    permission?: AppPermission;
}

export interface SidebarSection {
    title: string;
    items: SidebarItem[];
}

export const SIDEBAR_SECTIONS: SidebarSection[] = [
    {
        title: 'Quản lý bán hàng',
        items: [
            {
                label: 'Sản phẩm',
                href: '/dashboard/products',
                icon: HiOutlineCube,
                permission: 'product:read',
            },
            {
                label: 'Tạo sản phẩm',
                href: '/dashboard/products/new',
                icon: HiOutlinePlusCircle,
                permission: 'product:create',
            },
            {
                label: 'Đơn hàng',
                href: '/dashboard/orders',
                icon: HiOutlineClipboardList,
                permission: 'order:read',
            },
            {
                label: 'Cửa hàng',
                href: '/dashboard/shop',
                icon: HiOutlineOfficeBuilding,
                permission: 'shop:read',
            },
            {
                label: 'Voucher của shop',
                href: '/dashboard/vouchers',
                icon: HiOutlineTicket,
                permission: 'voucher:create:shop',
            },
        ],
    },
    {
        title: 'Quản trị hệ thống',
        items: [
            {
                label: 'Duyệt đơn Seller',
                href: '/dashboard/seller-applications',
                icon: HiOutlineDocumentText,
                permission: 'seller_application:read',
            },
            {
                label: 'Quản lý Users',
                href: '/dashboard/users',
                icon: HiOutlineUserGroup,
                permission: 'order:delete',
            },
            {
                label: 'Hoàn tiền',
                href: '/dashboard/refund-requests',
                icon: HiOutlineReceiptRefund,
                permission: 'refund:manage',
            },
            {
                label: 'Flash Sale',
                href: '/dashboard/flash-sale',
                icon: HiOutlineLightningBolt,
                permission: 'flash-sale:read',
            },
            {
                label: 'Voucher hệ thống',
                href: '/dashboard/admin/vouchers',
                icon: HiOutlineTicket,
                permission: 'voucher:create:platform',
            },
        ],
    },
];
