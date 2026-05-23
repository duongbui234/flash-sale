import SellerApplicationsTable from '@/modules/seller-application/components/SellerApplicationsTable';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';

export const metadata = {
    title: 'Duyệt đơn người bán | Lửa Admin',
    description: 'Quản lý và xét duyệt đơn đăng ký mở cửa hàng.',
};

export default function AdminSellerApplicationsPage() {
    return (
        <>
            <DashboardPageHeader
                eyebrow="Quản trị · Người bán"
                title="Đơn đăng ký người bán"
                desc="Phê duyệt hoặc từ chối các yêu cầu mở cửa hàng."
            />
            <DashboardSection>
                <SellerApplicationsTable />
            </DashboardSection>
        </>
    );
}
