'use client';

import Link from 'next/link';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { useCountdownToNextSession } from './useCountdownToNextSession';

/**
 * Editorial hero — full-bleed bone background, Fraunces display
 * supersize headline, secondary statement, double CTA.
 * Stack vertically on mobile; expand to asymmetric 12-col grid on desktop.
 */
export function HomeHero() {
    const cd = useCountdownToNextSession();

    return (
        <section className="relative overflow-hidden border-b border-haze">
            <Container size="xl" className="grid gap-12 py-14 md:py-24 lg:py-32 md:grid-cols-12 md:gap-8">
                <div className="md:col-span-7 lg:col-span-7 flex flex-col justify-between gap-12">
                    <div className="space-y-7">
                        <p className="eyebrow reveal" style={{ animationDelay: '0ms' }}>
                            Phiên flash-sale · Hai lượt mỗi tối
                        </p>

                        <h1
                            className="font-display text-[clamp(2.75rem,7vw,5.75rem)] leading-[0.95] tracking-[-0.025em] text-ink reveal"
                            style={{ animationDelay: '60ms' }}
                        >
                            Hàng tốt,{' '}
                            <span className="italic font-light text-ash">
                                được bán
                            </span>{' '}
                            đúng giờ.
                        </h1>

                        <p
                            className="max-w-xl text-[17px] leading-relaxed text-ink/80 reveal"
                            style={{ animationDelay: '140ms' }}
                        >
                            Mỗi tối, Lửa mở hai phiên flash sale lúc{' '}
                            <span className="font-mono tabular text-ink">20:00</span> và{' '}
                            <span className="font-mono tabular text-ink">22:00</span>. Mỗi phiên
                            là một bộ sưu tập có chọn lọc từ những người làm thủ công, xưởng nhỏ và
                            nhà sản xuất Việt mà chúng tôi tin tưởng.
                        </p>

                        <div
                            className="flex flex-wrap items-center gap-3 pt-2 reveal"
                            style={{ animationDelay: '220ms' }}
                        >
                            <Link
                                href="/flash-sale"
                                className="group inline-flex items-center gap-2 bg-ink text-bone px-6 py-3.5 text-[13px] font-medium tracking-[0.15em] uppercase hover:bg-rust transition-colors"
                            >
                                Xem phiên hôm nay
                                <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                            </Link>
                            <Link
                                href="/products"
                                className="group inline-flex items-center gap-2 border border-ink text-ink px-6 py-3.5 text-[13px] font-medium tracking-[0.15em] uppercase hover:bg-ink hover:text-bone transition-colors"
                            >
                                Cửa hàng chính
                                <ChevronRight className="h-4 w-4" />
                            </Link>
                        </div>
                    </div>

                    {/* Bottom row: small editorial stats */}
                    <dl
                        className="grid grid-cols-3 gap-4 border-t border-haze pt-6 reveal"
                        style={{ animationDelay: '320ms' }}
                    >
                        {[
                            { k: 'Lượt mở phiên', v: '1.480' },
                            { k: 'Người bán đối tác', v: '320+' },
                            { k: 'Tỉnh thành giao', v: '63/63' },
                        ].map((stat) => (
                            <div key={stat.k} className="space-y-1">
                                <dt className="text-[11px] uppercase tracking-[0.18em] text-ash">
                                    {stat.k}
                                </dt>
                                <dd className="font-display tabular text-2xl text-ink">
                                    {stat.v}
                                </dd>
                            </div>
                        ))}
                    </dl>
                </div>

                {/* Right column: countdown card with sun-down silhouette */}
                <div className="md:col-span-5 lg:col-span-5">
                    <div
                        className="relative h-full min-h-[360px] md:min-h-[480px] overflow-hidden border border-ink bg-velvet text-bone reveal"
                        style={{ animationDelay: '180ms' }}
                    >
                        {/* radial glow */}
                        <div
                            className="pointer-events-none absolute inset-x-0 -bottom-1/2 h-full"
                            style={{
                                background:
                                    'radial-gradient(60% 80% at 50% 100%, #FF4D29 0%, rgba(255,77,41,0.3) 30%, transparent 60%)',
                            }}
                        />
                        <div className="grain absolute inset-0 opacity-50" />
                        <div className="relative z-10 flex h-full flex-col justify-between p-7 md:p-10">
                            <div>
                                <span className="eyebrow text-bone/60">Phiên tiếp theo</span>
                                <p className="mt-3 font-display text-[36px] md:text-[44px] leading-[1] text-bone">
                                    {cd.label}
                                </p>
                                <p className="mt-2 text-sm text-bone/70">
                                    {cd.dayLabel}
                                </p>
                            </div>

                            <div className="space-y-5">
                                <div className="grid grid-cols-4 gap-2 md:gap-3">
                                    {cd.cells.map((cell) => (
                                        <div
                                            key={cell.label}
                                            className="border-t border-ember/40 pt-3"
                                        >
                                            <div className="font-mono tabular text-3xl md:text-5xl text-ember leading-none">
                                                {cell.value.toString().padStart(2, '0')}
                                            </div>
                                            <div className="mt-1 text-[10px] uppercase tracking-[0.18em] text-bone/60">
                                                {cell.label}
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <Link
                                    href="/flash-sale"
                                    className="group flex items-center justify-between border-t border-bone/20 pt-4 text-sm font-medium text-bone hover:text-ember transition-colors"
                                >
                                    <span>Hẹn tôi · thêm vào lịch</span>
                                    <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                                </Link>
                            </div>
                        </div>
                    </div>
                </div>
            </Container>
        </section>
    );
}
