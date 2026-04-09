'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronLeft, ChevronRight, LogOut, Home } from 'lucide-react';

import { useAuthStore } from '@/modules/auth';
import { SIDEBAR_SECTIONS } from '@/config/sidebar.config';
import type { SidebarItem } from '@/config/sidebar.config';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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
                'flex h-screen flex-col border-r bg-card transition-all duration-300 ease-in-out',
                collapsed ? 'w-[72px]' : 'w-64',
            )}
        >
            {/* Header */}
            <div className="flex h-16 items-center border-b px-4">
                <div className={cn('flex items-center gap-2 overflow-hidden', collapsed && 'justify-center w-full')}>
                    <span className="text-xl flex-shrink-0">⚡</span>
                    {!collapsed && (
                        <span className="text-lg font-bold whitespace-nowrap">Flash Sale</span>
                    )}
                </div>
            </div>

            {/* Role Badge */}
            {user && !collapsed && (
                <div className="px-4 py-3 border-b">
                    <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground flex-shrink-0">
                            {user.role[0]}
                        </div>
                        <div className="overflow-hidden">
                            <Badge variant="secondary" className="text-xs">{user.role}</Badge>
                            <p className="text-xs text-muted-foreground truncate mt-0.5">{user.id.slice(0, 8)}...</p>
                        </div>
                    </div>
                </div>
            )}
            {user && collapsed && (
                <div className="flex justify-center py-3 border-b">
                    <div
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
                        title={user.role}
                    >
                        {user.role[0]}
                    </div>
                </div>
            )}

            {/* Navigation */}
            <nav className="flex-1 overflow-y-auto px-3 py-4">
                {SIDEBAR_SECTIONS.map((section) => {
                    const visibleItems = section.items.filter(
                        (item) => !item.permission || can(item.permission),
                    );
                    if (visibleItems.length === 0) return null;

                    return (
                        <div key={section.title} className="mb-6">
                            {!collapsed && (
                                <h3 className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    {section.title}
                                </h3>
                            )}
                            {collapsed && <div className="mb-2 mx-3 border-t" />}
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
            <div className="border-t p-3 space-y-1">
                <Link
                    href="/"
                    title="Về trang chủ"
                    className={cn(
                        'flex items-center rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                        collapsed ? 'justify-center' : '',
                    )}
                >
                    <Home className="h-5 w-5 flex-shrink-0" />
                    {!collapsed && <span className="ml-3">Về trang chủ</span>}
                </Link>

                <Button
                    variant="ghost"
                    size="sm"
                    onClick={logout}
                    className={cn(
                        'w-full text-destructive hover:text-destructive hover:bg-destructive/10',
                        collapsed ? 'justify-center px-0' : 'justify-start',
                    )}
                    title="Đăng xuất"
                >
                    <LogOut className="h-5 w-5 flex-shrink-0" />
                    {!collapsed && <span className="ml-3">Đăng xuất</span>}
                </Button>

                {/* Collapse Toggle */}
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setCollapsed(!collapsed)}
                    className="w-full justify-center text-muted-foreground"
                    title={collapsed ? 'Mở rộng sidebar' : 'Thu gọn sidebar'}
                >
                    {collapsed ? (
                        <ChevronRight className="h-5 w-5" />
                    ) : (
                        <ChevronLeft className="h-5 w-5" />
                    )}
                </Button>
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
                    'group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200',
                    collapsed && 'justify-center',
                    isActive
                        ? 'bg-accent text-accent-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
            >
                <Icon
                    className={cn(
                        'h-5 w-5 flex-shrink-0 transition-colors',
                        isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground',
                    )}
                />
                {!collapsed && <span>{item.label}</span>}

                {/* Tooltip on hover when collapsed */}
                {collapsed && (
                    <span className="pointer-events-none absolute left-full ml-2 hidden whitespace-nowrap rounded-md bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg border group-hover:block z-50">
                        {item.label}
                    </span>
                )}
            </Link>
        </li>
    );
}
