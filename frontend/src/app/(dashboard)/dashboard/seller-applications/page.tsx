import SellerApplicationsTable from '@/modules/seller-application/components/SellerApplicationsTable';

export const metadata = {
    title: 'Duyệt đơn Seller | Flash Sale Admin',
    description: 'Quản lý và xét duyệt các đơn đăng ký trở thành người bán',
};

export default function AdminSellerApplicationsPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-2xl font-bold leading-7 text-gray-900 sm:truncate sm:text-3xl sm:tracking-tight">
                    Quản Lý Đơn Đăng Ký Người Bán
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                    Phê duyệt hoặc từ chối các người dùng muốn mở gian hàng trên hệ thống.
                </p>
            </div>
            
            <SellerApplicationsTable />
        </div>
    );
}
