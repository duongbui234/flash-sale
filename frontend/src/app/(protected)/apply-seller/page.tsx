import ApplySellerForm from '@/modules/seller-application/components/ApplySellerForm';

export const metadata = {
    title: 'Đăng Ký Bán Hàng | Flash Sale',
    description: 'Trở thành nhà bán hàng trên Flash Sale',
};

export default function ApplySellerPage() {
    return (
        <div className="min-h-screen bg-gray-50 py-12 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl">
                <ApplySellerForm />
            </div>
        </div>
    );
}
