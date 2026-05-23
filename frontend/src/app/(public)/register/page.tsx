'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, Mail, Lock, User, ArrowUpRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { authService, useAuthStore } from '@/modules/auth';

interface JwtError {
    response?: { data?: { message?: string } };
}

export default function RegisterPage() {
    const router = useRouter();
    const { setAuth } = useAuthStore();
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        try {
            const res = await authService.register({ email, password, name });
            const { accessToken, permissions } = res.data;
            const payload = JSON.parse(atob(accessToken.split('.')[1]));
            setAuth({ id: payload.sub, role: payload.role, permissions }, accessToken);
            router.push('/');
        } catch (err: unknown) {
            const e = err as JwtError;
            setError(e.response?.data?.message ?? 'Đăng ký thất bại');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Container size="xl" className="grid min-h-[calc(100vh-72px)] gap-12 py-12 md:grid-cols-2 md:py-20 md:gap-16">
            <div className="hidden md:flex flex-col justify-between">
                <div>
                    <p className="eyebrow">Lần đầu đến với Lửa?</p>
                    <h1 className="mt-4 font-display text-5xl lg:text-6xl tracking-[-0.025em] text-ink leading-[1.05]">
                        Bắt đầu{' '}
                        <span className="italic font-light text-ash">
                            câu chuyện mua sắm
                        </span>{' '}
                        của bạn.
                    </h1>
                    <p className="mt-6 max-w-md text-base leading-relaxed text-ash">
                        Tài khoản miễn phí, không tốn 30 giây để tạo. Bạn nhận được
                        ví voucher riêng, lịch phiên hàng tuần qua email, và lịch sử đơn hàng.
                    </p>
                </div>
                <ul className="space-y-3 text-sm text-ash">
                    {[
                        '·  Lưu voucher vào ví và sử dụng khi muốn',
                        '·  Nhận nhắc nhở 15 phút trước mỗi phiên',
                        '·  Theo dõi đơn hàng và yêu cầu hoàn tiền',
                    ].map((t) => (
                        <li key={t}>{t}</li>
                    ))}
                </ul>
            </div>

            <div className="flex flex-col justify-center">
                <div className="max-w-md w-full mx-auto md:mx-0">
                    <p className="eyebrow md:hidden">Đăng ký</p>
                    <h2 className="font-display text-3xl md:text-4xl text-ink tracking-tight md:mb-2">
                        Tạo tài khoản
                    </h2>
                    <p className="mt-2 text-sm text-ash">
                        Đã có tài khoản?{' '}
                        <Link
                            href="/login"
                            className="text-ink underline underline-offset-4 hover:text-ember"
                        >
                            Đăng nhập
                        </Link>
                    </p>

                    {error && (
                        <div className="mt-6 border border-rust bg-ember-soft/40 px-4 py-3 text-sm text-rust">
                            {error}
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="mt-8 space-y-5">
                        <div className="space-y-2">
                            <label htmlFor="name" className="block eyebrow text-ash">
                                Họ và tên
                            </label>
                            <div className="relative">
                                <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ash" strokeWidth={1.5} />
                                <input
                                    id="name"
                                    type="text"
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                    placeholder="Nguyễn Văn A"
                                    required
                                    className="w-full h-12 border border-haze bg-card pl-10 pr-3 text-base text-ink placeholder:text-ash/60 focus:outline-none focus:border-ink transition-colors"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label htmlFor="email" className="block eyebrow text-ash">
                                Email
                            </label>
                            <div className="relative">
                                <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ash" strokeWidth={1.5} />
                                <input
                                    id="email"
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder="ban@email.com"
                                    required
                                    className="w-full h-12 border border-haze bg-card pl-10 pr-3 text-base text-ink placeholder:text-ash/60 focus:outline-none focus:border-ink transition-colors"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label htmlFor="password" className="block eyebrow text-ash">
                                Mật khẩu
                            </label>
                            <div className="relative">
                                <Lock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ash" strokeWidth={1.5} />
                                <input
                                    id="password"
                                    type={showPassword ? 'text' : 'password'}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="Tối thiểu 8 ký tự"
                                    required
                                    minLength={8}
                                    className="w-full h-12 border border-haze bg-card pl-10 pr-10 text-base text-ink placeholder:text-ash/60 focus:outline-none focus:border-ink transition-colors"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((v) => !v)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ash hover:text-ink"
                                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                                >
                                    {showPassword ? (
                                        <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                                    ) : (
                                        <Eye className="h-4 w-4" strokeWidth={1.5} />
                                    )}
                                </button>
                            </div>
                        </div>

                        <button
                            type="submit"
                            disabled={loading}
                            className="group inline-flex w-full items-center justify-center gap-2 bg-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                        >
                            {loading ? 'Đang xử lý…' : 'Tạo tài khoản'}
                            <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                        </button>
                    </form>

                    <p className="mt-6 text-[11px] text-ash leading-relaxed">
                        Bằng việc đăng ký, bạn đồng ý với{' '}
                        <Link href="#" className="text-ink underline underline-offset-2">
                            điều khoản dịch vụ
                        </Link>{' '}
                        và{' '}
                        <Link href="#" className="text-ink underline underline-offset-2">
                            chính sách bảo mật
                        </Link>{' '}
                        của Lửa.
                    </p>
                </div>
            </div>
        </Container>
    );
}
