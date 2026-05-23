'use client';

import { Construction } from 'lucide-react';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';

export default function DashboardShopPage() {
    return (
        <>
            <DashboardPageHeader
                eyebrow="Bán hàng · Cấu hình"
                title="Hồ sơ cửa hàng"
                desc="Tên hiển thị, logo, mô tả, chính sách vận chuyển và đổi trả."
            />
            <DashboardSection>
                <div className="border border-haze border-dashed bg-card py-24 text-center">
                    <Construction
                        className="mx-auto h-8 w-8 text-ash mb-4"
                        strokeWidth={1.5}
                    />
                    <p className="font-display text-2xl text-ink mb-2">Sắp ra mắt</p>
                    <p className="text-sm text-ash max-w-md mx-auto">
                        Trang cấu hình cửa hàng sẽ sớm có mặt. Hiện tại bạn vẫn có thể
                        bán hàng bằng thông tin mặc định khi đăng ký.
                    </p>
                </div>
            </DashboardSection>
        </>
    );
}
