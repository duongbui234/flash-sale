'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuthStore } from '@/modules/auth';
import { SIDEBAR_SECTIONS } from '@/config/sidebar.config';
import type { SidebarItem } from '@/config/sidebar.config';
import { HiOutlineChevronLeft, HiOutlineChevronRight, HiOutlineLogout, HiOutlineHome } from 'react-icons/hi';

export function DashboardSidebar() {
    const [collapsed, setCollapsed] = useState(false);
    const pathname = usePathname();
    const can = useAuthStore((s) => s.can);
    const user = useAuthStore((s) => s.user);
    const logout = useAuthStore((s) => s.logout);

    return (
        <aside
            className={`flex h-screen flex-col border-r border-gray-200 bg-white transition-all duration-300 ease-in-out ${
                collapsed ? 'w-[72px]' : 'w-64'
            }`}
        >
            {/* Header */}
            <div className="flex h-16 items-center border-b border-gray-200 px-4">
                <div className={`flex items-center gap-2 overflow-hidden ${collapsed ? 'justify-center w-full' : ''}`}>
                    <span className="text-xl flex-shrink-0">⚡</span>
                    {!collapsed && (
                        <span className="text-lg font-bold text-gray-900 whitespace-nowrap">Flash Sale</span>
                    )}
                </div>
            </div>

            {/* Role Badge */}
            {user && !collapsed && (
                <div className="px-4 py-3 border-b border-gray-100">
                    <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-xs font-bold text-white flex-shrink-0">
                            {user.role[0]}
                        </div>
                        <div className="overflow-hidden">
                            <p className="text-sm font-medium text-gray-800 truncate">{user.role}</p>
                            <p className="text-xs text-gray-400 truncate">{user.id.slice(0, 8)}...</p>
                        </div>
                    </div>
                </div>
            )}
            {user && collapsed && (
                <div className="flex justify-center py-3 border-b border-gray-100">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-xs font-bold text-white" title={user.role}>
                        {user.role[0]}
                    </div>
                </div>
            )}

            {/* Navigation */}
            <nav className="flex-1 overflow-y-auto px-3 py-4">
                {SIDEBAR_SECTIONS.map((section) => {
                    const visibleItems = section.items.filter(
                        (item) => !item.permission || can(item.permission)
                    );
                    if (visibleItems.length === 0) return null;

                    return (
                        <div key={section.title} className="mb-6">
                            {!collapsed && (
                                <h3 className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                                    {section.title}
                                </h3>
                            )}
                            {collapsed && <div className="mb-2 mx-3 border-t border-gray-100" />}
                            <ul className="space-y-1">
                                {visibleItems.map((item) => (
                                    <SidebarLink
                                        key={item.href}
                                        item={item}
                                        isActive={pathname === item.href}
                                        collapsed={collapsed}
                                    />
                                ))}
                            </ul>
                        </div>
                    );
                })}
            </nav>

            {/* Footer Actions */}
            <div className="border-t border-gray-200 p-3 space-y-1">
                <Link
                    href="/"
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 ${
                        collapsed ? 'justify-center' : ''
                    }`}
                    title="Về trang chủ"
                >
                    <HiOutlineHome className="h-5 w-5 flex-shrink-0" />
                    {!collapsed && <span>Về trang chủ</span>}
                </Link>

                <button
                    onClick={logout}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-red-500 transition-colors hover:bg-red-50 hover:text-red-700 ${
                        collapsed ? 'justify-center' : ''
                    }`}
                    title="Đăng xuất"
                >
                    <HiOutlineLogout className="h-5 w-5 flex-shrink-0" />
                    {!collapsed && <span>Đăng xuất</span>}
                </button>

                {/* Collapse Toggle */}
                <button
                    onClick={() => setCollapsed(!collapsed)}
                    className="flex w-full items-center justify-center rounded-lg px-3 py-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
                    title={collapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'}
                >
                    {collapsed ? (
                        <HiOutlineChevronRight className="h-5 w-5" />
                    ) : (
                        <HiOutlineChevronLeft className="h-5 w-5" />
                    )}
                </button>
            </div>
        </aside>
    );
}

function SidebarLink({
    item,
    isActive,
    collapsed,
}: {
    item: SidebarItem;
    isActive: boolean;
    collapsed: boolean;
}) {
    const Icon = item.icon;

    return (
        <li>
            <Link
                href={item.href}
                title={collapsed ? item.label : undefined}
                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200 ${
                    collapsed ? 'justify-center' : ''
                } ${
                    isActive
                        ? 'bg-blue-50 text-blue-700 shadow-sm'
                        : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
            >
                <Icon className={`h-5 w-5 flex-shrink-0 transition-colors ${
                    isActive ? 'text-blue-600' : 'text-gray-400 group-hover:text-gray-600'
                }`} />
                {!collapsed && <span>{item.label}</span>}

                {/* Tooltip on hover when collapsed */}
                {collapsed && (
                    <span className="pointer-events-none absolute left-full ml-2 hidden whitespace-nowrap rounded-md bg-gray-900 px-2.5 py-1.5 text-xs text-white shadow-lg group-hover:block z-50">
                        {item.label}
                    </span>
                )}
            </Link>
        </li>
    );
}
