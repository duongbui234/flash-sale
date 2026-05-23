import Link from 'next/link';
import { Container } from '@/shared/components/layout';

export function StoryBlock() {
    return (
        <section className="border-t border-haze bg-bone">
            <Container size="xl" className="grid gap-12 py-20 md:py-32 md:grid-cols-12">
                <div className="md:col-span-5">
                    <p className="eyebrow">Câu chuyện</p>
                    <h2 className="mt-4 font-display text-4xl md:text-5xl lg:text-6xl tracking-[-0.025em] text-ink leading-[1]">
                        Một sàn,{' '}
                        <span className="italic font-light text-ash">
                            không vội
                        </span>{' '}
                        nhưng đúng giờ.
                    </h2>
                </div>
                <div className="md:col-span-6 md:col-start-7 space-y-6 text-[17px] leading-[1.7] text-ink/80">
                    <p>
                        Lửa không bán hai mươi ngàn sản phẩm cùng lúc. Chúng tôi mở phiên,
                        kể câu chuyện của người làm ra, rồi đóng cửa. Đợi đến tối hôm sau.
                    </p>
                    <p>
                        Một phiên = một bộ sưu tập. Một bộ sưu tập = một câu chuyện.
                        Người bán biết khách của họ, khách biết nguồn gốc món hàng. Giữa
                        chúng ta là một sàn flash-sale có chọn lọc — nơi tốc độ không
                        đánh đổi với chất lượng.
                    </p>
                    <p>
                        Hệ thống vận hành dưới nền hạ tầng được thiết kế để đứng vững
                        khi mười nghìn người cùng nhấn nút mua trong một giây — vẫn{' '}
                        <span className="italic">không bán quá tồn</span>, vẫn{' '}
                        <span className="italic">không trùng đơn</span>, vẫn{' '}
                        <span className="italic">đúng giá</span>.
                    </p>
                    <p className="pt-4">
                        <Link
                            href="/apply-seller"
                            className="border-b border-ink text-ink hover:border-ember hover:text-ember transition-colors pb-1"
                        >
                            Bạn cũng làm thủ công? Bán cùng chúng tôi →
                        </Link>
                    </p>
                </div>
            </Container>
        </section>
    );
}
