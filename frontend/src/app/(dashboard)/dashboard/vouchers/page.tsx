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
    useSellerVouchersQuery,
    useCreateSellerVoucherMutation,
    useDeleteSellerVoucherMutation,
    useUpdateSellerVoucherMutation,
    type Voucher,
} from '@/modules/voucher';
import {
    DashboardPageHeader,
    DashboardSection,
} from '@/shared/components/dashboard/DashboardPageHeader';
import { SellerVoucherForm } from './_components/SellerVoucherForm';

const VND_FORMATTER = new Intl.NumberFormat('vi-VN');
const DATE_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
});

function formatDiscountValue(v: Voucher): string {
    if (v.type === 'PERCENTAGE') {
        const max = v.maxDiscount
            ? ` · trần ${VND_FORMATTER.format(Number(v.maxDiscount))}₫`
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

export default function SellerVouchersPage() {
    const [open, setOpen] = useState(false);
    const { data, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } =
        useSellerVouchersQuery();
    const createMut = useCreateSellerVoucherMutation();
    const updateMut = useUpdateSellerVoucherMutation();
    const deleteMut = useDeleteSellerVoucherMutation();

    const vouchers = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <>
            <DashboardPageHeader
                eyebrow="Bán hàng · Marketing"
                title="Voucher của cửa hàng"
                desc="Tạo và quản lý mã giảm giá khách hàng có thể lưu vào ví."
                actions={
                    <button
                        type="button"
                        onClick={() => setOpen(true)}
                        className="inline-flex items-center gap-2 bg-ink px-4 py-2.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                    >
                        <Plus className="h-4 w-4" />
                        Tạo voucher
                    </button>
                }
            />

            <DashboardSection>
                {isPending ? (
                    <div className="space-y-2">
                        {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="h-12 animate-pulse bg-haze-soft" />
                        ))}
                    </div>
                ) : vouchers.length === 0 ? (
                    <div className="border border-haze bg-card py-24 text-center">
                        <p className="font-display text-2xl text-ink mb-2">Chưa có voucher</p>
                        <p className="text-sm text-ash">
                            Tạo voucher đầu tiên để khách hàng lưu vào ví.
                        </p>
                    </div>
                ) : (
                    <div className="border border-haze bg-card">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Mã</TableHead>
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
                                        <TableCell className="font-mono text-sm font-medium text-ink">
                                            {v.code}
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
                                                                        v.isActive
                                                                            ? 'Đã tắt voucher'
                                                                            : 'Đã bật voucher',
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
                        <DialogTitle>Tạo voucher mới</DialogTitle>
                    </DialogHeader>
                    <SellerVoucherForm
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
