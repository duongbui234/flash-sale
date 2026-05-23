'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, Search, User2, X } from 'lucide-react';
import { CartBadge } from '@/modules/cart';
import { NotificationBell } from '@/modules/notifications/components/NotificationBell';
import { SearchBar } from '@/modules/search';
import { useAuthStore } from '@/modules/auth';
import { ROUTES } from '@/config/routes';
import { cn } from '@/lib/utils';
import { BrandMark } from './BrandMark';
import { Container } from './Container';

interface NavItem {
    label: string;
    href: string;
    accent?: boolean;
}

const navItems: NavItem[] = [
    { label: 'Cửa hàng', href: ROUTES.PRODUCTS.LIST },
    { label: 'Flash sale', href: ROUTES.FLASH_SALE.LIST, accent: true },
    { label: 'Bộ sưu tập', href: '/categories' },
    { label: 'Voucher', href: '/vouchers' },
    { label: 'Đơn mua', href: ROUTES.ORDERS.LIST },
];

export function StorefrontHeader() {
    const [searchOpen, setSearchOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const pathname = usePathname();
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

    return (
        <header className="sticky top-0 z-40 border-b border-haze bg-bone/85 backdrop-blur-md supports-[backdrop-filter]:bg-bone/70">
            <Container size="xl" className="flex h-16 md:h-[72px] items-center gap-6">
                <button
                    type="button"
                    aria-label="Mở menu"
                    onClick={() => setMenuOpen((s) => !s)}
                    className="md:hidden -ml-2 inline-flex h-9 w-9 items-center justify-center text-ink hover:bg-haze-soft rounded-sm"
                >
                    {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>

                <BrandMark size="md" className="shrink-0" />

                <nav className="hidden md:flex items-center gap-7 ml-2">
                    {navItems.map((item) => {
                        const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                className={cn(
                                    'group relative inline-flex items-center text-sm font-medium tracking-tight transition-colors',
                                    isActive ? 'text-ink' : 'text-ash hover:text-ink',
                                )}
                            >
                                {item.accent ? (
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="relative inline-block h-1.5 w-1.5 rounded-full bg-ember pulse-ember" />
                                        {item.label}
                                    </span>
                                ) : (
                                    item.label
                                )}
                                <span
                                    className={cn(
                                        'absolute -bottom-1 left-0 h-[1px] bg-ink transition-all',
                                        isActive ? 'w-full' : 'w-0 group-hover:w-full',
                                    )}
                                />
                            </Link>
                        );
                    })}
                </nav>

                <div className="ml-auto flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => setSearchOpen((s) => !s)}
                        aria-label="Tìm kiếm"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-sm text-ink hover:bg-haze-soft transition-colors"
                    >
                        <Search className="h-[18px] w-[18px]" strokeWidth={1.5} />
                    </button>
                    {isAuthenticated ? (
                        <>
                            <NotificationBell />
                            <Link
                                href="/settings"
                                aria-label="Tài khoản"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-sm text-ink hover:bg-haze-soft transition-colors"
                            >
                                <User2 className="h-[18px] w-[18px]" strokeWidth={1.5} />
                            </Link>
                            <CartBadge />
                        </>
                    ) : (
                        <Link
                            href="/login"
                            className="ml-2 inline-flex items-center gap-1.5 border border-ink px-4 py-2 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                        >
                            Đăng nhập
                        </Link>
                    )}
                </div>
            </Container>

            {/* Search drawer — slides in below the nav */}
            {searchOpen && (
                <div className="border-t border-haze bg-bone reveal">
                    <Container size="xl" className="py-4">
                        <Suspense fallback={null}>
                            <SearchBar />
                        </Suspense>
                    </Container>
                </div>
            )}

            {/* Mobile menu — opens beneath header */}
            {menuOpen && (
                <div className="md:hidden border-t border-haze bg-bone reveal">
                    <Container size="xl" className="flex flex-col gap-1 py-4">
                        {navItems.map((item) => (
                            <Link
                                key={item.href}
                                href={item.href}
                                onClick={() => setMenuOpen(false)}
                                className="flex items-center justify-between border-b border-haze-soft py-3 text-base font-medium text-ink"
                            >
                                <span>{item.label}</span>
                                {item.accent && (
                                    <span className="text-[10px] uppercase tracking-[0.18em] text-ember">Live</span>
                                )}
                            </Link>
                        ))}
                    </Container>
                </div>
            )}
        </header>
    );
}
