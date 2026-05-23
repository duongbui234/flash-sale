'use client';

import { useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import {
    useAdminVouchersQuery,
    useCreateAdminVoucherMutation,
    useDeleteAdminVoucherMutation,
    useUpdateAdminVoucherMutation,
    type CouponKind,
    type Voucher,
} from '@/modules/voucher';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';
import { AdminVoucherForm } from './_components/AdminVoucherForm';

const VND_FORMATTER = new Intl.NumberFormat('vi-VN');
const DATE_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
});

function formatDiscountValue(v: Voucher): string {
    if (v.type === 'PERCENTAGE') {
        const max = v.maxDiscount
            ? ` · max ${VND_FORMATTER.format(Number(v.maxDiscount))}₫`
            : '';
        return `${v.discountValue}%${max}`;
    }
    return `${VND_FORMATTER.format(Number(v.discountValue))}₫`;
}

function getErrorMessage(err: unknown): string {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as
            | { message?: string | { code?: string }; code?: string }
            | undefined;
        if (typeof data?.message === 'string') return data.message;
        if (data?.code) return data.code;
    }
    return err instanceof Error ? err.message : 'Có lỗi xảy ra';
}

type KindFilter = '' | CouponKind;
type ActiveFilter = '' | 'true' | 'false';

export default function AdminVouchersPage() {
    const [open, setOpen] = useState(false);
    const [kindFilter, setKindFilter] = useState<KindFilter>('');
    const [activeFilter, setActiveFilter] = useState<ActiveFilter>('');

    const queryFilters = {
        kind: kindFilter || undefined,
        isActive: activeFilter === '' ? undefined : activeFilter === 'true',
    };

    const { data, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } =
        useAdminVouchersQuery(queryFilters);
    const createMut = useCreateAdminVoucherMutation();
    const updateMut = useUpdateAdminVoucherMutation();
    const deleteMut = useDeleteAdminVoucherMutation();

    const vouchers = data?.pages.flatMap((p) => p.items) ?? [];

    const selectCls =
        'h-10 border border-haze bg-card px-3 text-sm text-ink focus:outline-none focus:border-ink';

    return (
        <>
            <DashboardPageHeader
                eyebrow="Quản trị · Marketing"
                title="Voucher hệ thống"
                desc="Quản lý voucher platform + giám sát voucher của toàn bộ shop."
                actions={
                    <button
                        type="button"
                        onClick={() => setOpen(true)}
                        className="inline-flex items-center gap-2 bg-ink px-4 py-2.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                    >
                        <Plus className="h-4 w-4" />
                        Voucher mới
                    </button>
                }
            />

            <DashboardSection>
                <div className="flex flex-wrap items-center gap-4 mb-6">
                    <label className="flex items-center gap-2">
                        <span className="text-[11px] uppercase tracking-[0.15em] text-ash">
                            Loại
                        </span>
                        <select
                            value={kindFilter}
                            onChange={(e) => setKindFilter(e.target.value as KindFilter)}
                            className={selectCls}
                        >
                            <option value="">Tất cả</option>
                            <option value="DISCOUNT">DISCOUNT</option>
                            <option value="SHIPPING">SHIPPING</option>
                        </select>
                    </label>
                    <label className="flex items-center gap-2">
                        <span className="text-[11px] uppercase tracking-[0.15em] text-ash">
                            Trạng thái
                        </span>
                        <select
                            value={activeFilter}
                            onChange={(e) => setActiveFilter(e.target.value as ActiveFilter)}
                            className={selectCls}
                        >
                            <option value="">Tất cả</option>
                            <option value="true">Đang chạy</option>
                            <option value="false">Đã tắt</option>
                        </select>
                    </label>
                </div>

                {isPending ? (
                    <div className="space-y-2">
                        {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="h-12 animate-pulse bg-haze-soft" />
                        ))}
                    </div>
                ) : vouchers.length === 0 ? (
                    <div className="border border-haze bg-card py-20 text-center">
                        <p className="font-display text-2xl text-ink mb-2">Không có voucher</p>
                        <p className="text-sm text-ash">Không có voucher nào khớp với bộ lọc hiện tại.</p>
                    </div>
                ) : (
                    <div className="border border-haze bg-card">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Mã</TableHead>
                                    <TableHead>Loại</TableHead>
                                    <TableHead>Cửa hàng</TableHead>
                                    <TableHead>Giá trị</TableHead>
                                    <TableHead>Đã dùng</TableHead>
                                    <TableHead>HSD</TableHead>
                                    <TableHead>Trạng thái</TableHead>
                                    <TableHead className="text-right">Hành động</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {vouchers.map((v) => (
                                    <TableRow key={v.id}>
                                        <TableCell className="font-mono font-medium text-ink">
                                            {v.code}
                                        </TableCell>
                                        <TableCell>
                                            <Badge
                                                variant={v.kind === 'SHIPPING' ? 'moss' : 'outline'}
                                            >
                                                {v.kind}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-ash">
                                            {v.shopName ?? 'Platform'}
                                        </TableCell>
                                        <TableCell className="tabular">
                                            {formatDiscountValue(v)}
                                        </TableCell>
                                        <TableCell className="tabular text-ash">
                                            {v.usageCount}/{v.usageLimit || '∞'}
                                        </TableCell>
                                        <TableCell className="tabular text-ash">
                                            {DATE_FORMATTER.format(new Date(v.campaignEndDate))}
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant={v.isActive ? 'moss' : 'secondary'}>
                                                {v.isActive ? 'Đang chạy' : 'Đã tắt'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={updateMut.isPending}
                                                    onClick={() => {
                                                        updateMut.mutate(
                                                            { id: v.id, payload: { isActive: !v.isActive } },
                                                            {
                                                                onSuccess: () =>
                                                                    toast.success(
                                                                        v.isActive ? 'Đã tắt' : 'Đã bật',
                                                                    ),
                                                                onError: (err) =>
                                                                    toast.error(getErrorMessage(err)),
                                                            },
                                                        );
                                                    }}
                                                >
                                                    {v.isActive ? 'Tắt' : 'Bật'}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="destructive"
                                                    disabled={deleteMut.isPending}
                                                    onClick={() => {
                                                        if (!confirm(`Xoá voucher ${v.code}?`)) return;
                                                        deleteMut.mutate(v.id, {
                                                            onSuccess: () => toast.success('Đã xoá'),
                                                            onError: (err) =>
                                                                toast.error(getErrorMessage(err)),
                                                        });
                                                    }}
                                                >
                                                    Xoá
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}

                {hasNextPage && (
                    <div className="mt-6 flex justify-center">
                        <button
                            onClick={() => fetchNextPage()}
                            disabled={isFetchingNextPage}
                            className="border border-ink bg-card px-8 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-50"
                        >
                            {isFetchingNextPage ? 'Đang tải…' : 'Xem thêm'}
                        </button>
                    </div>
                )}
            </DashboardSection>

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Tạo voucher platform</DialogTitle>
                    </DialogHeader>
                    <AdminVoucherForm
                        isSubmitting={createMut.isPending}
                        onSubmit={async (payload) => {
                            try {
                                await createMut.mutateAsync(payload);
                                toast.success(`Đã tạo voucher ${payload.code}`);
                                setOpen(false);
                            } catch (err) {
                                toast.error(getErrorMessage(err));
                            }
                        }}
                    />
                </DialogContent>
            </Dialog>
        </>
    );
}
