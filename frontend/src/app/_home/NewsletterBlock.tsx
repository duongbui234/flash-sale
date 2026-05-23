import { Container } from '@/shared/components/layout';
import { ArrowUpRight } from 'lucide-react';

export function NewsletterBlock() {
    return (
        <section className="border-t border-haze bg-ink text-bone">
            <Container size="xl" className="py-16 md:py-24">
                <div className="grid gap-8 md:grid-cols-12">
                    <div className="md:col-span-7">
                        <p className="eyebrow text-bone/60">Đăng ký nhận tin</p>
                        <h2 className="mt-3 font-display text-3xl md:text-5xl tracking-tight">
                            Mỗi sáng thứ hai,{' '}
                            <span className="italic text-bone/70">
                                lịch phiên tuần này
                            </span>{' '}
                            sẽ tới hộp thư.
                        </h2>
                        <p className="mt-4 max-w-lg text-sm text-bone/70 leading-relaxed">
                            Không spam, chỉ lịch phiên + một câu chuyện ngắn về người bán.
                            Bạn có thể hủy bất kỳ lúc nào.
                        </p>
                    </div>
                    <form className="md:col-span-5 flex flex-col justify-center gap-4">
                        <label className="flex items-center gap-3 border-b border-bone/30 pb-3 focus-within:border-ember transition-colors">
                            <input
                                type="email"
                                placeholder="email@cua-ban.vn"
                                className="flex-1 bg-transparent text-base placeholder:text-bone/40 focus:outline-none"
                                aria-label="Email"
                            />
                            <button
                                type="submit"
                                className="group inline-flex items-center gap-1 text-sm font-medium text-bone hover:text-ember transition-colors"
                            >
                                Đăng ký
                                <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                            </button>
                        </label>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-bone/40">
                            Bằng việc đăng ký, bạn đồng ý với chính sách bảo mật của chúng tôi.
                        </p>
                    </form>
                </div>
            </Container>
        </section>
    );
}
