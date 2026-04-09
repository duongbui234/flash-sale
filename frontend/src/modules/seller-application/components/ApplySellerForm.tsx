'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { Clock, CheckCircle, AlertTriangle, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

import {
    sellerApplicationApi,
    type ApplySellerDto,
    type SellerApplication,
} from '../services/seller-application.service';

export default function ApplySellerForm() {
    const router = useRouter();
    const [status, setStatus] = useState<'LOADING' | 'PENDING' | 'REJECTED' | 'APPROVED' | 'NONE'>('LOADING');
    const [application, setApplication] = useState<SellerApplication | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState('');

    const {
        register,
        handleSubmit,
        formState: { errors },
    } = useForm<ApplySellerDto>();

    useEffect(() => {
        const fetchStatus = async () => {
            try {
                const res = await sellerApplicationApi.getMyApplication();
                if (res.data.application) {
                    setStatus(res.data.application.status);
                    setApplication(res.data.application);
                } else {
                    setStatus('NONE');
                }
            } catch (err) {
                console.error('Failed to fetch application status', err);
                setStatus('NONE');
            }
        };
        fetchStatus();
    }, []);

    const onSubmit = async (data: ApplySellerDto) => {
        setIsSubmitting(true);
        setError('');
        try {
            const res = await sellerApplicationApi.apply(data);
            setStatus('PENDING');
            setApplication(res.data.application);
        } catch (err: any) {
            setError(err.response?.data?.message || 'Có lỗi xảy ra khi nộp đơn. Vui lòng thử lại.');
        } finally {
            setIsSubmitting(false);
        }
    };

    // ── Loading State ──
    if (status === 'LOADING') {
        return (
            <div className="space-y-4 rounded-xl border bg-card p-8 shadow-sm">
                <Skeleton className="h-8 w-64" />
                <Skeleton className="h-4 w-96" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-24 w-full" />
            </div>
        );
    }

    // ── Pending State ──
    if (status === 'PENDING') {
        return (
            <div className="rounded-xl border bg-card p-8 text-center shadow-sm">
                <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
                    <Clock className="h-8 w-8 text-primary" />
                </div>
                <h3 className="mb-2 text-2xl font-bold">Đơn đang được xét duyệt</h3>
                <p className="mb-6 text-muted-foreground">
                    Hồ sơ mở Shop &quot;{application?.shopName}&quot; của bạn đang được ban quản trị xem xét.
                    Quá trình này có thể mất từ 1-3 ngày làm việc.
                </p>
                <Button onClick={() => router.push('/')}>Quay về trang chủ</Button>
            </div>
        );
    }

    // ── Approved State ──
    if (status === 'APPROVED') {
        return (
            <div className="rounded-xl border border-green-200 bg-green-50/50 p-8 text-center shadow-sm dark:border-green-900 dark:bg-green-950/20">
                <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/30">
                    <CheckCircle className="h-8 w-8 text-green-600" />
                </div>
                <h3 className="mb-2 text-2xl font-bold">Chúc mừng bạn!</h3>
                <p className="mb-6 text-muted-foreground">
                    Hồ sơ của bạn đã được duyệt. Chào mừng bạn gia nhập cộng đồng Flash Sale Seller.
                </p>
                <Button onClick={() => { window.location.href = '/dashboard/shop'; }}>
                    Vào kênh Quản Trị Shop
                </Button>
            </div>
        );
    }

    // ── Form State (NONE or REJECTED) ──
    return (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 rounded-xl border bg-card p-8 shadow-sm">
            <div className="border-b pb-6">
                <h2 className="text-2xl font-bold">Đăng ký trở thành Seller</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                    Điền các thông tin cơ bản về cửa hàng của bạn. Chúng tôi sẽ duyệt hồ sơ để đảm bảo chất lượng sàn.
                </p>
            </div>

            {error && (
                <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
                    {error}
                </div>
            )}

            {status === 'REJECTED' && (
                <div className="rounded-lg border border-orange-200 bg-orange-50 p-4 dark:border-orange-900 dark:bg-orange-950/20">
                    <h3 className="flex items-center font-semibold text-orange-800 dark:text-orange-400">
                        <AlertTriangle className="mr-2 h-5 w-5" />
                        Đơn đăng ký trước đó bị từ chối
                    </h3>
                    <p className="mt-1 text-sm text-orange-700 dark:text-orange-500">
                        Lý do: {application?.rejectReason}
                    </p>
                    <p className="mt-2 text-xs text-orange-600 dark:text-orange-600">
                        Bạn có thể sửa lại thông tin và nộp lại đơn bên dưới.
                    </p>
                </div>
            )}

            <div className="grid grid-cols-1 gap-6">
                <div className="space-y-2">
                    <Label htmlFor="shopName">
                        Tên Cửa Hàng <span className="text-destructive">*</span>
                    </Label>
                    <Input
                        id="shopName"
                        placeholder="Ví dụ: Flash Sale Official"
                        {...register('shopName', { required: 'Tên cửa hàng không được để trống' })}
                    />
                    {errors.shopName && (
                        <p className="text-xs text-destructive">{errors.shopName.message}</p>
                    )}
                </div>

                <div className="space-y-2">
                    <Label htmlFor="taxCode">Mã số thuế / CCCD</Label>
                    <Input
                        id="taxCode"
                        {...register('taxCode')}
                    />
                </div>

                <div className="space-y-2">
                    <Label htmlFor="description">Mô tả Shop</Label>
                    <Textarea
                        id="description"
                        rows={4}
                        placeholder="Bạn dự định kinh doanh mặt hàng gì?"
                        {...register('description')}
                    />
                </div>
            </div>

            <div className="flex items-center justify-end gap-4 pt-4">
                <Button type="button" variant="ghost" onClick={() => router.push('/')}>
                    Hủy
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {isSubmitting
                        ? 'Đang nộp đơn...'
                        : status === 'REJECTED'
                            ? 'Nộp Lại Đơn'
                            : 'Nộp Đơn'}
                </Button>
            </div>
        </form>
    );
}
