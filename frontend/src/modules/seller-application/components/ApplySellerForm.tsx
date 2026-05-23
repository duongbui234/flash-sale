'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { Clock, Check, AlertTriangle, Loader2, ArrowUpRight } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
    sellerApplicationApi,
    type ApplySellerDto,
    type SellerApplication,
} from '../services/seller-application.service';

type Status = 'LOADING' | 'PENDING' | 'REJECTED' | 'APPROVED' | 'NONE';

function Field({
    label,
    required,
    children,
    error,
    hint,
}: {
    label: string;
    required?: boolean;
    children: React.ReactNode;
    error?: string;
    hint?: string;
}) {
    return (
        <div className="space-y-2">
            <label className="block eyebrow text-ash">
                {label}
                {required && <span className="ml-0.5 text-rust">*</span>}
            </label>
            {children}
            {error && <p className="text-xs text-rust">{error}</p>}
            {!error && hint && <p className="text-xs text-ash">{hint}</p>}
        </div>
    );
}

export default function ApplySellerForm() {
    const router = useRouter();
    const [status, setStatus] = useState<Status>('LOADING');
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
                // BE có thể trả `{ data: null }` khi user chưa có application →
                // dùng optional chaining để defensive với mọi response shape.
                const app = res?.data?.application ?? null;
                if (app) {
                    setStatus(app.status);
                    setApplication(app);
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
            const app = res?.data?.application ?? null;
            if (app) setApplication(app);
        } catch (err: unknown) {
            const e = err as { response?: { data?: { message?: string } } };
            setError(
                e.response?.data?.message ?? 'Có lỗi xảy ra khi nộp đơn. Vui lòng thử lại.',
            );
        } finally {
            setIsSubmitting(false);
        }
    };

    // ── Loading ─────────────────────────────────────────────
    if (status === 'LOADING') {
        return (
            <div className="space-y-4 border border-haze bg-card p-8">
                <div className="h-8 w-1/2 animate-pulse bg-haze-soft" />
                <div className="h-4 w-3/4 animate-pulse bg-haze-soft" />
                <div className="h-11 w-full animate-pulse bg-haze-soft" />
                <div className="h-11 w-full animate-pulse bg-haze-soft" />
                <div className="h-28 w-full animate-pulse bg-haze-soft" />
            </div>
        );
    }

    // ── Pending ─────────────────────────────────────────────
    if (status === 'PENDING') {
        return (
            <div className="border border-haze bg-card p-10 text-center">
                <div className="mx-auto mb-6 inline-flex h-14 w-14 items-center justify-center rounded-full bg-amber-glow/15">
                    <Clock className="h-6 w-6 text-amber-glow" strokeWidth={1.5} />
                </div>
                <p className="eyebrow text-amber-glow">Đang xét duyệt</p>
                <h3 className="mt-3 font-display text-3xl text-ink tracking-tight">
                    Hồ sơ đang được xem xét
                </h3>
                <p className="mt-3 max-w-md mx-auto text-sm text-ash leading-relaxed">
                    Đơn mở cửa hàng{' '}
                    {application?.shopName && (
                        <em className="text-ink">&laquo;{application.shopName}&raquo;</em>
                    )}{' '}
                    đang được ban quản trị xét duyệt. Quá trình thường mất 1–3 ngày làm việc.
                </p>
                <button
                    type="button"
                    onClick={() => router.push('/')}
                    className="mt-8 inline-flex items-center gap-2 border border-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors"
                >
                    Về trang chủ
                </button>
            </div>
        );
    }

    // ── Approved ────────────────────────────────────────────
    if (status === 'APPROVED') {
        return (
            <div className="border border-moss/40 bg-moss/[0.06] p-10 text-center">
                <div className="mx-auto mb-6 inline-flex h-14 w-14 items-center justify-center rounded-full bg-moss/15">
                    <Check className="h-6 w-6 text-moss" strokeWidth={2} />
                </div>
                <p className="eyebrow text-moss">Chào mừng bạn</p>
                <h3 className="mt-3 font-display text-3xl text-ink tracking-tight">
                    Hồ sơ đã được duyệt
                </h3>
                <p className="mt-3 max-w-md mx-auto text-sm text-ash leading-relaxed">
                    Bạn chính thức gia nhập cộng đồng người bán của Lửa. Cửa hàng đã sẵn sàng,
                    có thể bắt đầu đăng sản phẩm ngay.
                </p>
                <button
                    type="button"
                    onClick={() => {
                        window.location.href = '/dashboard/shop';
                    }}
                    className="mt-8 group inline-flex items-center gap-2 bg-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                >
                    Vào kênh bán hàng
                    <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
            </div>
        );
    }

    // ── Form (NONE / REJECTED) ──────────────────────────────
    return (
        <form
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-7 border border-haze bg-card p-8"
        >
            {error && (
                <div className="border border-rust bg-ember-soft/40 px-4 py-3 text-sm text-rust">
                    {error}
                </div>
            )}

            {status === 'REJECTED' && (
                <div className="border border-rust/40 bg-ember-soft/30 px-5 py-4">
                    <p className="flex items-center gap-2 eyebrow text-rust">
                        <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
                        Đơn trước đó bị từ chối
                    </p>
                    <p className="mt-2 text-sm text-ink">Lý do: {application?.rejectReason}</p>
                    <p className="mt-2 text-xs text-ash">
                        Bạn có thể sửa thông tin và nộp lại đơn bên dưới.
                    </p>
                </div>
            )}

            <Field label="Tên cửa hàng" required error={errors.shopName?.message}>
                <Input
                    placeholder="Ví dụ: Gốm Bát Tràng — Tô Nguyễn"
                    {...register('shopName', {
                        required: 'Tên cửa hàng không được để trống',
                    })}
                />
            </Field>

            <Field label="Mã số thuế / CCCD" hint="Tuỳ chọn — giúp tăng độ tin cậy hồ sơ.">
                <Input {...register('taxCode')} />
            </Field>

            <Field
                label="Mô tả cửa hàng"
                hint="Bạn dự định bán hàng gì? Câu chuyện của xưởng / sản phẩm?"
            >
                <Textarea
                    rows={5}
                    placeholder="Chúng tôi là xưởng gốm thủ công, ba thế hệ tại Bát Tràng…"
                    {...register('description')}
                />
            </Field>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3 border-t border-haze pt-6">
                <button
                    type="button"
                    onClick={() => router.push('/')}
                    className="inline-flex items-center justify-center px-5 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ash hover:text-ink transition-colors"
                >
                    Huỷ
                </button>
                <button
                    type="submit"
                    disabled={isSubmitting}
                    className="group inline-flex items-center justify-center gap-2 bg-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                >
                    {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {isSubmitting
                        ? 'Đang nộp đơn…'
                        : status === 'REJECTED'
                          ? 'Nộp lại đơn'
                          : 'Nộp đơn'}
                    {!isSubmitting && (
                        <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    )}
                </button>
            </div>
        </form>
    );
}
