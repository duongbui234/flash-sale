'use client';

import { Construction } from 'lucide-react';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';

export default function DashboardUsersPage() {
    return (
        <>
            <DashboardPageHeader
                eyebrow="Quản trị · Người dùng"
                title="Quản lý người dùng"
                desc="Tra cứu, khoá / mở tài khoản, gán vai trò người dùng."
            />
            <DashboardSection>
                <div className="border border-haze border-dashed bg-card py-24 text-center">
                    <Construction
                        className="mx-auto h-8 w-8 text-ash mb-4"
                        strokeWidth={1.5}
                    />
                    <p className="font-display text-2xl text-ink mb-2">Sắp ra mắt</p>
                    <p className="text-sm text-ash max-w-md mx-auto">
                        Trang này đang trong giai đoạn phát triển — sẽ sớm cho phép admin
                        tìm kiếm và quản lý tài khoản người dùng.
                    </p>
                </div>
            </DashboardSection>
        </>
    );
}
