'use client';

import { useState } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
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
import { SellerVoucherForm } from './_components/SellerVoucherForm';

// ============================================================================
// /dashboard/vouchers — seller quản lý voucher của shop mình.
// BE auto resolve shop từ JWT (ownerId → shop), nên FE không cần truyền shopId.
// ============================================================================

const VND_FORMATTER = new Intl.NumberFormat('vi-VN');
const DATE_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
});

function formatDiscountValue(v: Voucher): string {
    if (v.type === 'PERCENTAGE') {
        const max = v.maxDiscount ? ` (tối đa ${VND_FORMATTER.format(Number(v.maxDiscount))}đ)` : '';
        return `${v.discountValue}%${max}`;
    }
    return `${VND_FORMATTER.format(Number(v.discountValue))}đ`;
}

function getErrorMessage(err: unknown): string {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { message?: string | { code?: string }; code?: string } | undefined;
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
        <div className="space-y-6">
            <header className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold">Voucher của shop</h1>
                    <p className="text-sm text-muted-foreground">
                        Tạo và quản lý voucher giảm giá cho shop của bạn.
                    </p>
                </div>
                <Button onClick={() => setOpen(true)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Tạo voucher
                </Button>
            </header>

            {isPending ? (
                <div className="space-y-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <Skeleton key={i} className="h-12" />
                    ))}
                </div>
            ) : vouchers.length === 0 ? (
                <div className="rounded-xl border border-dashed bg-card p-12 text-center text-muted-foreground">
                    Chưa có voucher nào — tạo voucher đầu tiên để khách hàng có thể lưu vào ví
                </div>
            ) : (
                <div className="rounded-xl border bg-card">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Code</TableHead>
                                <TableHead>Giá trị</TableHead>
                                <TableHead>Đã dùng</TableHead>
                                <TableHead>HSD</TableHead>
                                <TableHead>Trạng thái</TableHead>
                                <TableHead className="text-right">Thao tác</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {vouchers.map((v) => (
                                <TableRow key={v.id}>
                                    <TableCell className="font-mono text-sm font-semibold">
                                        {v.code}
                                    </TableCell>
                                    <TableCell>{formatDiscountValue(v)}</TableCell>
                                    <TableCell>
                                        {v.usageCount}/{v.usageLimit || '∞'}
                                    </TableCell>
                                    <TableCell>
                                        {DATE_FORMATTER.format(new Date(v.campaignEndDate))}
                                    </TableCell>
                                    <TableCell>
                                        {v.isActive ? (
                                            <Badge variant="default">Đang chạy</Badge>
                                        ) : (
                                            <Badge variant="secondary">Đã tắt</Badge>
                                        )}
                                    </TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex justify-end gap-1">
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
                                                        onSuccess: () => toast.success('Đã xoá voucher'),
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
                <div className="flex justify-center">
                    <Button
                        variant="outline"
                        onClick={() => fetchNextPage()}
                        disabled={isFetchingNextPage}
                    >
                        {isFetchingNextPage ? 'Đang tải...' : 'Tải thêm'}
                    </Button>
                </div>
            )}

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
        </div>
    );
}
