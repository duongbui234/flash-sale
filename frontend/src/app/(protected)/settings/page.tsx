'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, Package, Star, Ticket, Wallet, Receipt, ArrowUpRight, LogOut, User2 } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { useAuthStore } from '@/modules/auth';

interface MenuItem {
    href: string;
    label: string;
    desc: string;
    Icon: React.ElementType;
}

const menu: MenuItem[] = [
    { href: '/orders', label: 'Đơn mua', desc: 'Theo dõi và quản lý đơn hàng đã đặt', Icon: Package },
    { href: '/refund-requests/me', label: 'Hoàn tiền', desc: 'Yêu cầu hoàn tiền đã gửi', Icon: Receipt },
    { href: '/account/reviews', label: 'Đánh giá của tôi', desc: 'Các review bạn đã viết', Icon: Star },
    { href: '/vouchers/my', label: 'Ví voucher', desc: 'Mã giảm giá bạn đã lưu', Icon: Wallet },
    { href: '/vouchers', label: 'Voucher Hub', desc: 'Khám phá voucher mới hôm nay', Icon: Ticket },
    { href: '/settings/notifications', label: 'Cài đặt thông báo', desc: 'Bật / tắt từng loại thông báo', Icon: Bell },
];

export default function SettingsPage() {
    const user = useAuthStore((s) => s.user);
    const logout = useAuthStore((s) => s.logout);
    const router = useRouter();

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="xl" className="py-10 md:py-14">
                    <p className="eyebrow">Tài khoản</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Trang cá nhân.
                    </h1>
                    {user?.id && (
                        <p className="mt-2 font-mono tabular text-xs text-ash">
                            ID: {user.id.slice(0, 8).toUpperCase()}…
                        </p>
                    )}
                </Container>
            </section>

            <Container size="xl" className="py-10 grid gap-6 lg:grid-cols-[280px_1fr]">
                <aside>
                    <div className="border border-haze bg-card p-6">
                        <div className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-bone border border-haze">
                            <User2 className="h-6 w-6 text-ink" strokeWidth={1.5} />
                        </div>
                        <p className="mt-4 font-display text-xl text-ink tracking-tight">
                            Người dùng
                        </p>
                        {user?.role && (
                            <p className="mt-1 text-[11px] uppercase tracking-[0.15em] text-ash">
                                Vai trò · {user.role}
                            </p>
                        )}
                        <button
                            type="button"
                            onClick={() => {
                                logout();
                                router.push('/');
                            }}
                            className="mt-6 inline-flex w-full items-center justify-between gap-2 border border-haze px-4 py-2.5 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:border-rust hover:text-rust transition-colors"
                        >
                            Đăng xuất
                            <LogOut className="h-4 w-4" />
                        </button>
                    </div>
                </aside>

                <div className="grid gap-3 sm:grid-cols-2">
                    {menu.map((item) => (
                        <Link
                            key={item.href}
                            href={item.href}
                            className="group flex items-start gap-4 border border-haze bg-card px-5 py-5 hover:border-ink/40 transition-colors"
                        >
                            <span className="inline-flex h-10 w-10 items-center justify-center rounded-sm border border-haze bg-bone shrink-0 group-hover:bg-ink group-hover:border-ink group-hover:text-bone transition-colors">
                                <item.Icon className="h-4 w-4" strokeWidth={1.5} />
                            </span>
                            <div className="flex-1 min-w-0">
                                <p className="font-display text-lg text-ink tracking-tight">
                                    {item.label}
                                </p>
                                <p className="mt-0.5 text-xs text-ash">{item.desc}</p>
                            </div>
                            <ArrowUpRight className="h-4 w-4 text-ash mt-1 group-hover:text-ink transition-colors" />
                        </Link>
                    ))}
                </div>
            </Container>
        </div>
    );
}
