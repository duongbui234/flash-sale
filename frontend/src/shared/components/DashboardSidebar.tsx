'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronLeft, ChevronRight, LogOut, Home } from 'lucide-react';

import { useAuthStore } from '@/modules/auth';
import { SIDEBAR_SECTIONS } from '@/config/sidebar.config';
import type { SidebarItem } from '@/config/sidebar.config';
import { BrandMark } from '@/shared/components/layout/BrandMark';
import { cn } from '@/lib/utils';

export function DashboardSidebar() {
    const [collapsed, setCollapsed] = useState(false);
    const pathname = usePathname();
    const can = useAuthStore((s) => s.can);
    const user = useAuthStore((s) => s.user);
    const logout = useAuthStore((s) => s.logout);

    return (
        <aside
            className={cn(
                'sticky top-0 flex h-screen flex-col border-r border-haze bg-card transition-[width] duration-300 ease-in-out',
                collapsed ? 'w-[68px]' : 'w-64',
            )}
        >
            {/* Brand */}
            <div
                className={cn(
                    'flex h-16 items-center border-b border-haze',
                    collapsed ? 'justify-center px-2' : 'px-5',
                )}
            >
                {collapsed ? (
                    <BrandMark size="sm" href="/dashboard/products" />
                ) : (
                    <BrandMark size="md" href="/dashboard/products" />
                )}
            </div>

            {/* Role chip */}
            {user && (
                <div
                    className={cn(
                        'flex items-center gap-3 border-b border-haze px-4 py-4',
                        collapsed && 'justify-center px-2',
                    )}
                >
                    <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-bone text-xs font-medium">
                        {user.role[0]}
                    </div>
                    {!collapsed && (
                        <div className="overflow-hidden">
                            <p className="text-[10px] uppercase tracking-[0.18em] text-ash">
                                {user.role}
                            </p>
                            <p className="font-mono tabular text-xs text-ink/80 truncate">
                                {user.id.slice(0, 8)}…
                            </p>
                        </div>
                    )}
                </div>
            )}

            {/* Navigation */}
            <nav className="flex-1 overflow-y-auto px-2 py-4">
                {SIDEBAR_SECTIONS.map((section) => {
                    const visibleItems = section.items.filter(
                        (item) => !item.permission || can(item.permission),
                    );
                    if (visibleItems.length === 0) return null;

                    return (
                        <div key={section.title} className="mb-6">
                            {!collapsed && (
                                <h3 className="mb-2 px-3 eyebrow text-ash">{section.title}</h3>
                            )}
                            {collapsed && <div className="mb-2 mx-3 rule" />}
                            <ul className="space-y-0.5">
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

            {/* Footer */}
            <div className="border-t border-haze p-2 space-y-1">
                <Link
                    href="/"
                    title="Về cửa hàng"
                    className={cn(
                        'flex items-center rounded-sm px-3 py-2.5 text-sm font-medium text-ash hover:bg-haze-soft hover:text-ink transition-colors',
                        collapsed && 'justify-center',
                    )}
                >
                    <Home className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                    {!collapsed && <span className="ml-3">Về cửa hàng</span>}
                </Link>

                <button
                    type="button"
                    onClick={logout}
                    title="Đăng xuất"
                    className={cn(
                        'flex w-full items-center rounded-sm px-3 py-2.5 text-sm font-medium text-rust hover:bg-rust/10 transition-colors',
                        collapsed && 'justify-center',
                    )}
                >
                    <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                    {!collapsed && <span className="ml-3">Đăng xuất</span>}
                </button>

                <button
                    type="button"
                    onClick={() => setCollapsed(!collapsed)}
                    className="flex w-full items-center justify-center rounded-sm px-3 py-2 text-sm text-ash hover:bg-haze-soft hover:text-ink transition-colors"
                    title={collapsed ? 'Mở rộng' : 'Thu gọn'}
                >
                    {collapsed ? (
                        <ChevronRight className="h-4 w-4" />
                    ) : (
                        <ChevronLeft className="h-4 w-4" />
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
                className={cn(
                    'group relative flex items-center gap-3 rounded-sm px-3 py-2.5 text-sm font-medium transition-colors',
                    collapsed && 'justify-center',
                    isActive
                        ? 'bg-ink text-bone'
                        : 'text-ink/80 hover:bg-haze-soft hover:text-ink',
                )}
            >
                <Icon className={cn('h-4 w-4 shrink-0')} />
                {!collapsed && <span className="truncate">{item.label}</span>}

                {collapsed && (
                    <span className="pointer-events-none absolute left-full ml-2 hidden whitespace-nowrap rounded-sm bg-ink px-2.5 py-1 text-xs text-bone shadow-lg group-hover:block z-50">
                        {item.label}
                    </span>
                )}
            </Link>
        </li>
    );
}
