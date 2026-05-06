'use client';

import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useCreateCampaignMutation } from '@/modules/flash-sale';
import { AdminCampaignForm } from '@/modules/flash-sale/components/AdminCampaignForm';
import { ROUTES } from '@/config/routes';

// ============================================================================
// /dashboard/flash-sale/new — admin tạo campaign DRAFT mới.
// ============================================================================

export default function AdminFlashSaleNewPage() {
    const router = useRouter();
    const mutation = useCreateCampaignMutation();

    return (
        <div className="mx-auto max-w-2xl space-y-6">
            <header>
                <h1 className="text-2xl font-bold">Tạo campaign Flash Sale</h1>
                <p className="text-sm text-muted-foreground">
                    Sau khi tạo, thêm items + schedule để hệ thống tự pre-warm + activate.
                </p>
            </header>

            <Card>
                <CardHeader>
                    <CardTitle>Thông tin campaign</CardTitle>
                </CardHeader>
                <CardContent>
                    <AdminCampaignForm
                        isSubmitting={mutation.isPending}
                        onSubmit={async (input) => {
                            try {
                                const created = await mutation.mutateAsync(input);
                                toast.success(`Đã tạo campaign "${created.name}"`);
                                router.push(ROUTES.DASHBOARD.FLASH_SALE_DETAIL(created.id));
                            } catch (err: unknown) {
                                const e = err as { response?: { data?: { msg?: string } } };
                                toast.error(e.response?.data?.msg ?? 'Không tạo được campaign');
                            }
                        }}
                    />
                </CardContent>
            </Card>
        </div>
    );
}
