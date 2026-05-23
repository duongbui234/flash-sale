import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { Container } from './Container';

const columns = [
    {
        heading: 'Khám phá',
        links: [
            { label: 'Tất cả sản phẩm', href: '/products' },
            { label: 'Flash sale đang diễn ra', href: '/flash-sale' },
            { label: 'Bộ sưu tập theo mùa', href: '/categories' },
            { label: 'Voucher hôm nay', href: '/vouchers' },
        ],
    },
    {
        heading: 'Tài khoản',
        links: [
            { label: 'Đăng nhập', href: '/login' },
            { label: 'Tạo tài khoản', href: '/register' },
            { label: 'Đơn hàng của tôi', href: '/orders' },
            { label: 'Yêu cầu hoàn tiền', href: '/refund-requests/me' },
        ],
    },
    {
        heading: 'Bán hàng',
        links: [
            { label: 'Trở thành người bán', href: '/apply-seller' },
            { label: 'Bảng điều khiển bán hàng', href: '/dashboard/products' },
            { label: 'Chính sách hoa hồng', href: '#' },
            { label: 'Tài liệu dành cho seller', href: '#' },
        ],
    },
    {
        heading: 'Hỗ trợ',
        links: [
            { label: 'Trung tâm trợ giúp', href: '#' },
            { label: 'Chính sách vận chuyển', href: '#' },
            { label: 'Đổi trả & hoàn tiền', href: '#' },
            { label: 'Liên hệ', href: '#' },
        ],
    },
] as const;

export function Footer() {
    return (
        <footer className="mt-24 border-t border-haze bg-bone">
            <Container size="xl" className="py-16">
                <div className="grid gap-12 md:grid-cols-12">
                    <div className="md:col-span-4">
                        <BrandMark size="xl" />
                        <p className="mt-6 max-w-sm text-[15px] leading-relaxed text-ash">
                            Một sàn flash-sale có chọn lọc — chúng tôi mở phiên hai lần mỗi tối,
                            mỗi phiên một câu chuyện. Đăng ký để không bỏ lỡ.
                        </p>
                        <form className="mt-6 flex max-w-sm items-center gap-2 border-b border-ink py-2">
                            <input
                                type="email"
                                placeholder="email@lua.vn"
                                className="flex-1 bg-transparent text-sm placeholder:text-ash focus:outline-none"
                                aria-label="Email đăng ký nhận tin"
                            />
                            <button
                                type="submit"
                                className="group inline-flex items-center gap-1 text-sm font-medium text-ink"
                            >
                                Đăng ký
                                <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                            </button>
                        </form>
                    </div>

                    {columns.map((col) => (
                        <div key={col.heading} className="md:col-span-2">
                            <h3 className="eyebrow mb-5">{col.heading}</h3>
                            <ul className="space-y-3">
                                {col.links.map((l) => (
                                    <li key={l.label}>
                                        <Link
                                            href={l.href}
                                            className="text-[14px] text-ink/80 hover:text-ember transition-colors"
                                        >
                                            {l.label}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>

                <div className="mt-16 flex flex-col items-start justify-between gap-4 border-t border-haze pt-8 md:flex-row md:items-center">
                    <p className="text-xs text-ash">© {new Date().getFullYear()} Lửa — Mọi quyền được bảo lưu.</p>
                    <div className="flex items-center gap-6 text-xs text-ash">
                        <Link href="#" className="hover:text-ink">Điều khoản</Link>
                        <Link href="#" className="hover:text-ink">Bảo mật</Link>
                        <Link href="#" className="hover:text-ink">Cookies</Link>
                        <span className="font-mono tabular text-[11px]">v0.13</span>
                    </div>
                </div>
            </Container>
        </footer>
    );
}
