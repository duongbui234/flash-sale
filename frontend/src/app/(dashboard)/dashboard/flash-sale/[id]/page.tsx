'use client';

import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CountdownTimer } from '@/components/flash-sale/CountdownTimer';
import {
    useAddItemsMutation,
    useCampaignDetailQuery,
    useCancelCampaignMutation,
    useRemoveItemMutation,
    useScheduleCampaignMutation,
} from '@/modules/flash-sale';
import { CampaignStatusBadge } from '@/modules/flash-sale/components/CampaignStatusBadge';
import { AdminItemPicker } from '@/modules/flash-sale/components/AdminItemPicker';
import { ROUTES } from '@/config/routes';

// ============================================================================
// /dashboard/flash-sale/[id] — admin detail page với Tabs (Info / Items / Schedule).
// ============================================================================

export default function AdminFlashSaleDetailPage() {
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const id = params.id;

    const { data: campaign, isLoading } = useCampaignDetailQuery(id, {
        // Polling 5s khi ACTIVE để theo dõi soldCount realtime.
        refetchInterval: 5000,
    });

    const addItemsMutation = useAddItemsMutation(id);
    const removeItemMutation = useRemoveItemMutation(id);
    const scheduleMutation = useScheduleCampaignMutation(id);
    const cancelMutation = useCancelCampaignMutation(id);

    if (isLoading) {
        return (
            <div className="space-y-4">
                <Skeleton className="h-8 w-1/3" />
                <Skeleton className="h-32" />
            </div>
        );
    }

    if (!campaign) {
        return <div className="p-8 text-center text-muted-foreground">Không tìm thấy campaign</div>;
    }

    const isDraft = campaign.status === 'DRAFT';
    const isScheduled = campaign.status === 'SCHEDULED';
    const isLive = campaign.status === 'ACTIVE';
    const isUpcoming = campaign.status === 'SCHEDULED' || campaign.status === 'PRE_WARMING';

    const handleSchedule = async () => {
        try {
            await scheduleMutation.mutateAsync();
            toast.success('Đã schedule campaign');
        } catch (err: unknown) {
            const e = err as { response?: { data?: { msg?: string } } };
            toast.error(e.response?.data?.msg ?? 'Không schedule được');
        }
    };

    const handleCancel = async () => {
        if (!confirm('Bạn chắc chắn muốn huỷ campaign này?')) return;
        try {
            await cancelMutation.mutateAsync();
            toast.success('Đã huỷ campaign');
        } catch (err: unknown) {
            const e = err as { response?: { data?: { msg?: string } } };
            toast.error(e.response?.data?.msg ?? 'Không huỷ được');
        }
    };

    return (
        <div className="space-y-6">
            <header className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <Button variant="ghost" size="sm" onClick={() => router.push(ROUTES.DASHBOARD.FLASH_SALE)}>
                        ← Quay lại
                    </Button>
                    <h1 className="mt-1 flex items-center gap-2 text-2xl font-bold">
                        {campaign.name}
                        <CampaignStatusBadge status={campaign.status} />
                    </h1>
                    <p className="text-sm text-muted-foreground">/{campaign.slug}</p>
                </div>
                <div className="flex gap-2">
                    {isDraft && (
                        <Button onClick={handleSchedule} disabled={scheduleMutation.isPending}>
                            {scheduleMutation.isPending ? 'Đang schedule...' : 'Schedule campaign'}
                        </Button>
                    )}
                    {(isDraft || isScheduled) && (
                        <Button variant="destructive" onClick={handleCancel} disabled={cancelMutation.isPending}>
                            Huỷ campaign
                        </Button>
                    )}
                </div>
            </header>

            <Tabs defaultValue="info">
                <TabsList>
                    <TabsTrigger value="info">Thông tin</TabsTrigger>
                    <TabsTrigger value="items">Sản phẩm ({campaign.items.length})</TabsTrigger>
                    <TabsTrigger value="schedule">Lịch chạy</TabsTrigger>
                </TabsList>

                <TabsContent value="info">
                    <Card>
                        <CardHeader>
                            <CardTitle>Cấu hình</CardTitle>
                        </CardHeader>
                        <CardContent className="grid gap-4 sm:grid-cols-2">
                            <Field label="Tên" value={campaign.name} />
                            <Field label="Slug" value={campaign.slug} />
                            <Field label="Bắt đầu" value={new Date(campaign.startTime).toLocaleString('vi-VN')} />
                            <Field label="Kết thúc" value={new Date(campaign.endTime).toLocaleString('vi-VN')} />
                            <Field label="Max/user" value={campaign.maxUserPerSku} />
                            <Field label="Batch size" value={campaign.queueBatchSize} />
                            <Field label="Interval (ms)" value={campaign.queueIntervalMs} />
                            <Field label="Stock source" value={campaign.stockSource ?? 'db'} />
                        </CardContent>
                    </Card>
                </TabsContent>

                <TabsContent value="items">
                    <AdminItemPicker
                        existingItems={campaign.items}
                        canEdit={isDraft}
                        onAdd={async (input) => {
                            try {
                                await addItemsMutation.mutateAsync([input]);
                                toast.success('Đã thêm item');
                            } catch (err: unknown) {
                                const e = err as { response?: { data?: { msg?: string } } };
                                toast.error(e.response?.data?.msg ?? 'Không thêm được item');
                            }
                        }}
                        onRemove={async (itemId) => {
                            try {
                                await removeItemMutation.mutateAsync(itemId);
                                toast.success('Đã xoá item');
                            } catch (err: unknown) {
                                const e = err as { response?: { data?: { msg?: string } } };
                                toast.error(e.response?.data?.msg ?? 'Không xoá được item');
                            }
                        }}
                    />
                </TabsContent>

                <TabsContent value="schedule">
                    <Card>
                        <CardHeader>
                            <CardTitle>Lịch chạy</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3 text-sm">
                            {isDraft && <p>Campaign chưa được schedule. Click &ldquo;Schedule campaign&rdquo; ở trên.</p>}
                            {isUpcoming && (
                                <p>
                                    Bắt đầu sau: <CountdownTimer target={campaign.startTime} className="font-medium" />
                                </p>
                            )}
                            {isLive && (
                                <p>
                                    Kết thúc sau: <CountdownTimer target={campaign.endTime} className="font-medium" />
                                </p>
                            )}
                            {(campaign.status === 'ENDED' || campaign.status === 'CANCELLED') && (
                                <p>Campaign đã kết thúc.</p>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>
        </div>
    );
}

function Field({ label, value }: { label: string; value: string | number }) {
    return (
        <div>
            <p className="text-xs uppercase text-muted-foreground">{label}</p>
            <p className="text-sm font-medium">{String(value)}</p>
        </div>
    );
}
