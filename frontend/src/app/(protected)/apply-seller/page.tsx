import ApplySellerForm from '@/modules/seller-application/components/ApplySellerForm';
import { Container } from '@/shared/components/layout';

export const metadata = {
    title: 'Đăng ký bán hàng | Lửa',
    description: 'Trở thành nhà bán hàng trên sàn flash sale Lửa.',
};

export default function ApplySellerPage() {
    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="lg" className="py-12 md:py-20">
                    <p className="eyebrow">Bán hàng cùng Lửa</p>
                    <h1 className="mt-3 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Đăng ký mở cửa hàng
                    </h1>
                    <p className="mt-4 max-w-xl text-base leading-relaxed text-ash">
                        Lửa là sàn flash-sale chọn lọc — chúng tôi tuyển những người làm thủ
                        công, xưởng nhỏ và nhà sản xuất Việt. Mỗi đơn đăng ký được duyệt
                        thủ công bởi đội ngũ vận hành.
                    </p>
                </Container>
            </section>
            <Container size="md" className="py-10 md:py-16">
                <ApplySellerForm />
            </Container>
        </div>
    );
}
