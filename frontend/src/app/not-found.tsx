import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';

export default function NotFound() {
    return (
        <div className="min-h-screen bg-bone flex items-center justify-center">
            <Container size="md" className="text-center py-20">
                <p className="eyebrow">Lỗi 404</p>
                <h1 className="mt-4 font-display text-[clamp(5rem,18vw,12rem)] leading-none tracking-[-0.04em] text-ink">
                    Trang biến mất.
                </h1>
                <p className="mt-6 max-w-md mx-auto text-base leading-relaxed text-ash">
                    Trang bạn tìm không tồn tại — có thể đã được đổi tên, hoặc đường dẫn
                    bị gõ sai. Hãy quay lại và thử một lối khác.
                </p>
                <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
                    <Link
                        href="/"
                        className="group inline-flex items-center gap-2 bg-ink px-6 py-3.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                    >
                        Về trang chủ
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </Link>
                    <Link
                        href="/products"
                        className="inline-flex items-center gap-2 border border-ink px-6 py-3.5 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                    >
                        Đến cửa hàng
                    </Link>
                </div>
            </Container>
        </div>
    );
}
