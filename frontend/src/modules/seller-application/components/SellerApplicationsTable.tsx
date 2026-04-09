'use client';

import { useEffect, useState } from 'react';
import { type ColumnDef } from '@tanstack/react-table';
import { MoreHorizontal, Check, X } from 'lucide-react';

import { DataTable, DataTableColumnHeader } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

import { sellerApplicationApi, type SellerApplication } from '../services/seller-application.service';

export default function SellerApplicationsTable() {
    const [applications, setApplications] = useState<SellerApplication[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

    // Approve confirmation
    const [approveTarget, setApproveTarget] = useState<SellerApplication | null>(null);

    // Reject dialog
    const [rejectTarget, setRejectTarget] = useState<SellerApplication | null>(null);
    const [rejectReason, setRejectReason] = useState('');

    const fetchApplications = async () => {
        try {
            const res = await sellerApplicationApi.getPending();
            const items = res.data.applications || res.data || [];
            setApplications(Array.isArray(items) ? items : []);
        } catch (error) {
            console.error('Failed to fetch applications', error);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchApplications();
    }, []);

    const handleApprove = async () => {
        if (!approveTarget) return;
        setActionLoadingId(approveTarget.id);
        setApproveTarget(null);
        try {
            await sellerApplicationApi.approve(approveTarget.id);
            fetchApplications();
        } catch (error) {
            alert('Lỗi duyệt đơn');
            console.error(error);
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleReject = async () => {
        if (!rejectTarget || !rejectReason.trim()) return;
        setActionLoadingId(rejectTarget.id);
        setRejectTarget(null);
        try {
            await sellerApplicationApi.reject(rejectTarget.id, { reason: rejectReason });
            setRejectReason('');
            fetchApplications();
        } catch (error) {
            alert('Lỗi từ chối đơn');
            console.error(error);
        } finally {
            setActionLoadingId(null);
        }
    };

    // ── Column Definitions ─────────────────────────────
    const columns: ColumnDef<SellerApplication>[] = [
        {
            accessorKey: 'userId',
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title="Người nộp" />
            ),
            cell: ({ row }) => {
                const userId = row.getValue('userId') as string;
                return (
                    <div>
                        <p className="font-medium text-sm">User ID</p>
                        <p className="text-xs text-muted-foreground" title={userId}>
                            {userId.substring(0, 8)}...
                        </p>
                    </div>
                );
            },
        },
        {
            accessorKey: 'shopName',
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title="Thông tin Shop" />
            ),
            cell: ({ row }) => {
                const app = row.original;
                return (
                    <div className="max-w-xs">
                        <p className="font-semibold">{app.shopName}</p>
                        {app.taxCode && (
                            <Badge variant="secondary" className="mt-1 text-xs">
                                MST: {app.taxCode}
                            </Badge>
                        )}
                        {app.description && (
                            <p className="text-xs text-muted-foreground mt-1 truncate" title={app.description}>
                                {app.description}
                            </p>
                        )}
                    </div>
                );
            },
        },
        {
            accessorKey: 'createdAt',
            header: ({ column }) => (
                <DataTableColumnHeader column={column} title="Ngày nộp" />
            ),
            cell: ({ row }) => {
                const date = new Date(row.getValue('createdAt') as string);
                return (
                    <span className="text-sm text-muted-foreground">
                        {date.toLocaleDateString('vi-VN')}
                    </span>
                );
            },
        },
        {
            id: 'actions',
            header: () => <span>Thao tác</span>,
            cell: ({ row }) => {
                const app = row.original;
                const isProcessing = actionLoadingId === app.id;                

                return (
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={<button type="button" />}
                            className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                        >
                            {isProcessing ? (
                                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                            ) : (
                                <MoreHorizontal className="h-4 w-4" />
                            )}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuGroup>
                                <DropdownMenuLabel>Thao tác</DropdownMenuLabel>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setApproveTarget(app)}>
                                    <Check className="mr-2 h-4 w-4 text-green-600" />
                                    Duyệt đơn
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setRejectTarget(app)}>
                                    <X className="mr-2 h-4 w-4 text-destructive" />
                                    Từ chối
                                </DropdownMenuItem>
                            </DropdownMenuGroup>
                        </DropdownMenuContent>
                    </DropdownMenu>
                );
            },
        },
    ];

    return (
        <>
            <div className="space-y-4">
                <div>
                    <h3 className="text-lg font-semibold">Danh sách đơn chờ duyệt</h3>
                    <p className="text-sm text-muted-foreground">
                        Quản trị viên cần xem xét kỹ MST và mô tả shop trước khi duyệt.
                    </p>
                </div>

                <DataTable
                    columns={columns}
                    data={applications}
                    isLoading={isLoading}
                    emptyMessage="Không có đơn đăng ký nào đang chờ duyệt."
                    pageSize={10}
                />
            </div>

            {/* ── Approve Confirmation ── */}
            <AlertDialog open={!!approveTarget} onOpenChange={(open) => !open && setApproveTarget(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Xác nhận duyệt đơn?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Bạn sắp duyệt đơn đăng ký shop <strong>{approveTarget?.shopName}</strong>.
                            User sẽ được nâng cấp lên role <Badge>SELLER</Badge> và một Shop mới sẽ được tạo tự động.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Hủy</AlertDialogCancel>
                        <AlertDialogAction onClick={handleApprove}>
                            <Check className="mr-2 h-4 w-4" />
                            Duyệt
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* ── Reject Dialog ── */}
            <Dialog open={!!rejectTarget} onOpenChange={(open) => { if (!open) { setRejectTarget(null); setRejectReason(''); } }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Từ chối đơn: {rejectTarget?.shopName}</DialogTitle>
                        <DialogDescription>
                            Vui lòng nhập lý do từ chối để User có thể chỉnh sửa và nộp lại.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-2 py-4">
                        <Label htmlFor="reject-reason">Lý do từ chối</Label>
                        <Textarea
                            id="reject-reason"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Ví dụ: Tên shop vi phạm tiêu chuẩn cộng đồng"
                            rows={3}
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => { setRejectTarget(null); setRejectReason(''); }}>
                            Hủy
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={!rejectReason.trim()}
                            onClick={handleReject}
                        >
                            <X className="mr-2 h-4 w-4" />
                            Xác nhận từ chối
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
