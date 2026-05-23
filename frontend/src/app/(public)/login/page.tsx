'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, Mail, Lock, ArrowUpRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { authService, useAuthStore } from '@/modules/auth';

interface JwtError {
    response?: { data?: { message?: string } };
}

export default function LoginPage() {
    const router = useRouter();
    const { setAuth } = useAuthStore();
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
            const res = await authService.login({ email, password });
            const { accessToken, permissions } = res.data;
            const payload = JSON.parse(atob(accessToken.split('.')[1]));
            setAuth({ id: payload.sub, role: payload.role, permissions }, accessToken);
            router.push('/');
        } catch (err: unknown) {
            const e = err as JwtError;
            setError(e.response?.data?.message ?? 'Đăng nhập thất bại');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Container size="xl" className="grid min-h-[calc(100vh-72px)] gap-12 py-12 md:grid-cols-2 md:py-20 md:gap-16">
            {/* Brand statement column — hidden on mobile to keep focus on the form */}
            <div className="hidden md:flex flex-col justify-between">
                <div>
                    <p className="eyebrow">Chào mừng quay lại</p>
                    <h1 className="mt-4 font-display text-5xl lg:text-6xl tracking-[-0.025em] text-ink leading-[1.05]">
                        Tối nay,{' '}
                        <span className="italic font-light text-ash">
                            phiên sale
                        </span>{' '}
                        20:00.
                    </h1>
                    <p className="mt-6 max-w-md text-base leading-relaxed text-ash">
                        Đăng nhập để theo dõi đơn hàng, lưu voucher vào ví, và nhận
                        nhắc nhở mỗi khi phiên mới bắt đầu.
                    </p>
                </div>
                <ul className="space-y-2 text-sm text-ash">
                    {[
                        ['1.480', 'lượt mở phiên trong năm 2026'],
                        ['320+', 'người bán đối tác trên toàn quốc'],
                        ['63/63', 'tỉnh thành chúng tôi giao tới'],
                    ].map(([n, t]) => (
                        <li key={String(t)} className="flex items-baseline gap-4">
                            <span className="font-display tabular text-2xl text-ink min-w-[80px]">
                                {n}
                            </span>
                            <span>{t}</span>
                        </li>
                    ))}
                </ul>
            </div>

            {/* Form column */}
            <div className="flex flex-col justify-center">
                <div className="max-w-md w-full mx-auto md:mx-0">
                    <p className="eyebrow md:hidden">Đăng nhập</p>
                    <h2 className="font-display text-3xl md:text-4xl text-ink tracking-tight md:mb-2">
                        Đăng nhập
                    </h2>
                    <p className="mt-2 text-sm text-ash">
                        Chưa có tài khoản?{' '}
                        <Link
                            href="/register"
                            className="text-ink underline underline-offset-4 hover:text-ember"
                        >
                            Tạo tài khoản mới
                        </Link>
                    </p>

                    {error && (
                        <div className="mt-6 border border-rust bg-ember-soft/40 px-4 py-3 text-sm text-rust">
                            {error}
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="mt-8 space-y-5">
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
                                    autoFocus
                                    className="w-full h-12 border border-haze bg-card pl-10 pr-3 text-base text-ink placeholder:text-ash/60 focus:outline-none focus:border-ink transition-colors"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <div className="flex items-baseline justify-between">
                                <label htmlFor="password" className="block eyebrow text-ash">
                                    Mật khẩu
                                </label>
                                <Link
                                    href="/forgot-password"
                                    className="text-xs text-ash hover:text-ink"
                                >
                                    Quên mật khẩu?
                                </Link>
                            </div>
                            <div className="relative">
                                <Lock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ash" strokeWidth={1.5} />
                                <input
                                    id="password"
                                    type={showPassword ? 'text' : 'password'}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="••••••••"
                                    required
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
                            {loading ? 'Đang xử lý…' : 'Đăng nhập'}
                            <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                        </button>
                    </form>

                    <div className="my-8 flex items-center gap-4">
                        <span className="h-px flex-1 bg-haze" />
                        <span className="text-[11px] uppercase tracking-[0.18em] text-ash">
                            Hoặc
                        </span>
                        <span className="h-px flex-1 bg-haze" />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <button
                            type="button"
                            className="inline-flex items-center justify-center gap-2 border border-haze bg-card py-3 text-sm font-medium text-ink hover:border-ink transition-colors"
                        >
                            <span className="font-display text-lg">G</span> Google
                        </button>
                        <button
                            type="button"
                            className="inline-flex items-center justify-center gap-2 border border-haze bg-card py-3 text-sm font-medium text-ink hover:border-ink transition-colors"
                        >
                            <span className="font-display text-lg">f</span> Facebook
                        </button>
                    </div>
                </div>
            </div>
        </Container>
    );
}
