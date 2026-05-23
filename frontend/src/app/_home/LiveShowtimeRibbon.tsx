'use client';

import Link from 'next/link';
import { Flame, ArrowUpRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { useCampaignsQuery } from '@/modules/flash-sale';

/**
 * Horizontal showtime ribbon — picks ACTIVE or SCHEDULED campaigns,
 * scrolls horizontally on mobile, grid 3-col on desktop. Visual switch
 * to ember mode for a quick "showtime" moment without invading the
 * whole page.
 */
export function LiveShowtimeRibbon() {
    const { data, isPending } = useCampaignsQuery({
        statuses: ['ACTIVE', 'SCHEDULED', 'PRE_WARMING'],
        limit: 6,
    });
    const campaigns = data ?? [];

    if (!isPending && campaigns.length === 0) return null;

    return (
        <section className="ember relative overflow-hidden bg-velvet text-bone">
            <div
                className="absolute inset-0 opacity-50 pointer-events-none"
                style={{
                    background:
                        'radial-gradient(80% 100% at 10% 100%, rgba(255,77,41,0.35), transparent 60%), radial-gradient(60% 80% at 90% 0%, rgba(232,162,58,0.25), transparent 70%)',
                }}
            />
            <Container size="xl" className="relative py-14 md:py-20">
                <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
                    <div>
                        <p className="eyebrow text-bone/60 flex items-center gap-2">
                            <Flame className="h-3 w-3 text-ember" strokeWidth={2.5} />
                            Đang lên đèn · Showtime
                        </p>
                        <h2 className="mt-3 font-display text-3xl md:text-5xl tracking-tight">
                            Phiên bán đang sáng đèn.
                        </h2>
                    </div>
                    <Link
                        href="/flash-sale"
                        className="group inline-flex items-center gap-1 text-sm text-bone/80 hover:text-bone"
                    >
                        Xem tất cả phiên
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                </div>

                <div className="mt-10 grid gap-4 md:grid-cols-3">
                    {isPending
                        ? Array.from({ length: 3 }).map((_, i) => (
                              <div
                                  key={i}
                                  className="h-44 animate-pulse border border-ember/20 bg-ember/5"
                              />
                          ))
                        : campaigns.slice(0, 3).map((c) => {
                              const isLive = c.status === 'ACTIVE';
                              const startAt = new Date(c.startTime);
                              return (
                                  <Link
                                      key={c.id}
                                      href={`/flash-sale/${c.slug ?? c.id}`}
                                      className="group relative flex flex-col gap-3 border border-ember/25 bg-ink/40 p-6 hover:border-ember transition-colors min-h-[180px]"
                                  >
                                      <div className="flex items-center justify-between">
                                          <span
                                              className={
                                                  isLive
                                                      ? 'inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-ember'
                                                      : 'inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-bone/60'
                                              }
                                          >
                                              {isLive && (
                                                  <span className="h-1.5 w-1.5 rounded-full bg-ember pulse-ember" />
                                              )}
                                              {isLive ? 'On air' : 'Sắp lên'}
                                          </span>
                                          <span className="font-mono tabular text-xs text-bone/60">
                                              {startAt.toLocaleString('vi-VN', {
                                                  hour: '2-digit',
                                                  minute: '2-digit',
                                                  day: '2-digit',
                                                  month: '2-digit',
                                              })}
                                          </span>
                                      </div>
                                      <h3 className="font-display text-xl md:text-2xl text-bone leading-tight line-clamp-2">
                                          {c.name}
                                      </h3>
                                      <p className="text-sm text-bone/60">
                                          {c.items.length} sản phẩm trong phiên
                                      </p>
                                      <span className="mt-auto inline-flex items-center gap-1 text-sm font-medium text-ember">
                                          {isLive ? 'Vào phiên ngay' : 'Đặt nhắc nhở'}
                                          <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                                      </span>
                                  </Link>
                              );
                          })}
                </div>
            </Container>
        </section>
    );
}
