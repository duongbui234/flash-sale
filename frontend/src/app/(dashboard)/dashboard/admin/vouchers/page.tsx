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
    useAdminVouchersQuery,
    useCreateAdminVoucherMutation,
    useDeleteAdminVoucherMutation,
    useUpdateAdminVoucherMutation,
    type CouponKind,
    type Voucher,
} from '@/modules/voucher';
import { AdminVoucherForm } from './_components/AdminVoucherForm';

// ============================================================================
// /dashboard/admin/vouchers — admin quản lý toàn bộ voucher hệ thống.
// Filter theo kind (DISCOUNT/SHIPPING) + isActive.
// Khác seller page: thêm cột Shop để phân biệt voucher platform vs voucher shop.
// ============================================================================

const VND_FORMATTER = new Intl.NumberFormat('vi-VN');
const DATE_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
});

const SELECT_CLASS =
    'h-9 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';

function formatDiscountValue(v: Voucher): string {
    if (v.type === 'PERCENTAGE') {
        const max = v.maxDiscount ? ` (max ${VND_FORMATTER.format(Number(v.maxDiscount))}đ)` : '';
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

    return (
        <div className="space-y-6">
            <header className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-bold">Voucher hệ thống</h1>
                    <p className="text-sm text-muted-foreground">
                        Quản lý voucher platform + giám sát voucher của toàn bộ shop.
                    </p>
                </div>
                <Button onClick={() => setOpen(true)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Tạo voucher platform
                </Button>
            </header>

            <div className="flex flex-wrap gap-3">
                <div className="flex items-center gap-2">
                    <label htmlFor="kind-filter" className="text-sm text-muted-foreground">
                        Loại:
                    </label>
                    <select
                        id="kind-filter"
                        value={kindFilter}
                        onChange={(e) => setKindFilter(e.target.value as KindFilter)}
                        className={SELECT_CLASS}
                    >
                        <option value="">Tất cả</option>
                        <option value="DISCOUNT">DISCOUNT</option>
                        <option value="SHIPPING">SHIPPING</option>
                    </select>
                </div>
                <div className="flex items-center gap-2">
                    <label htmlFor="active-filter" className="text-sm text-muted-foreground">
                        Trạng thái:
                    </label>
                    <select
                        id="active-filter"
                        value={activeFilter}
                        onChange={(e) => setActiveFilter(e.target.value as ActiveFilter)}
                        className={SELECT_CLASS}
                    >
                        <option value="">Tất cả</option>
                        <option value="true">Đang chạy</option>
                        <option value="false">Đã tắt</option>
                    </select>
                </div>
            </div>

            {isPending ? (
                <div className="space-y-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <Skeleton key={i} className="h-12" />
                    ))}
                </div>
            ) : vouchers.length === 0 ? (
                <div className="rounded-xl border border-dashed bg-card p-12 text-center text-muted-foreground">
                    Không có voucher nào khớp filter
                </div>
            ) : (
                <div className="rounded-xl border bg-card">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Code</TableHead>
                                <TableHead>Kind</TableHead>
                                <TableHead>Shop</TableHead>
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
                                    <TableCell>
                                        <Badge variant={v.kind === 'SHIPPING' ? 'secondary' : 'outline'}>
                                            {v.kind}
                                        </Badge>
                                    </TableCell>
                                    <TableCell className="text-sm text-muted-foreground">
                                        {v.shopName ?? 'Platform'}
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
        </div>
    );
}
