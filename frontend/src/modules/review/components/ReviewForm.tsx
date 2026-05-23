'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Video, X, Loader2 } from 'lucide-react';
import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import { env } from '@/config/env';
import { useCreateReviewMutation } from '../hooks/useCreateReviewMutation';
import { Stars } from './Stars';

interface Props {
    productId: string;
    orderItemId: string;
    onDone?: () => void;
}

interface SignResponse {
    isDuplicate: boolean;
    fileObjectId: string;
    postURL?: string;
    formData?: Record<string, string>;
    objectKey?: string;
    url?: string;
}

async function sha256Hex(file: File): Promise<string> {
    const buf = await file.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

async function uploadFile(
    endpoint: 'review-image' | 'review-video',
    file: File,
): Promise<string> {
    const checksum = await sha256Hex(file);
    const envelope = (await apiClient.post(`/upload/${endpoint}`, {
        originalName: file.name,
        mimeType: file.type,
        size: file.size,
        checksum,
    })) as unknown as ResponseDto<SignResponse>;
    const r = envelope.data;

    if (r.isDuplicate && r.url) return r.url;

    if (r.postURL && r.formData) {
        const fd = new FormData();
        for (const [k, v] of Object.entries(r.formData)) {
            fd.append(k, v);
        }
        fd.append('file', file);
        const res = await fetch(r.postURL, { method: 'POST', body: fd });
        if (!res.ok) {
            throw new Error(`Upload thất bại (${res.status}): ${await res.text()}`);
        }
    }

    return `${env.MINIO_URL}/${r.objectKey}`;
}

const RATING_LABELS: Record<number, string> = {
    1: 'Rất tệ',
    2: 'Không hài lòng',
    3: 'Tạm được',
    4: 'Hài lòng',
    5: 'Rất hài lòng',
};

export function ReviewForm({ productId, orderItemId, onDone }: Props) {
    const [rating, setRating] = useState(5);
    const [comment, setComment] = useState('');
    const [images, setImages] = useState<string[]>([]);
    const [videoUrl, setVideoUrl] = useState<string | undefined>();
    const [busy, setBusy] = useState(false);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const videoInputRef = useRef<HTMLInputElement>(null);
    const m = useCreateReviewMutation(productId);

    async function handleImages(files: FileList | null) {
        if (!files) return;
        setBusy(true);
        try {
            for (const f of Array.from(files)) {
                if (images.length >= 9) break;
                const url = await uploadFile('review-image', f);
                setImages((x) => (x.length >= 9 ? x : [...x, url]));
            }
        } finally {
            setBusy(false);
        }
    }

    async function handleVideo(file: File | undefined) {
        if (!file) return;
        setBusy(true);
        try {
            const url = await uploadFile('review-video', file);
            setVideoUrl(url);
        } finally {
            setBusy(false);
        }
    }

    return (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                m.mutate(
                    { orderItemId, rating, comment, images, videoUrl },
                    { onSuccess: onDone },
                );
            }}
            className="space-y-6"
        >
            {/* Rating */}
            <div className="space-y-3">
                <p className="eyebrow text-ash">Chấm điểm sản phẩm</p>
                <div className="flex items-center gap-4">
                    <Stars value={rating} onChange={setRating} size={28} />
                    <span className="font-display italic text-lg text-ash">
                        {RATING_LABELS[rating]}
                    </span>
                </div>
            </div>

            <div className="rule" />

            {/* Comment */}
            <div className="space-y-2">
                <div className="flex items-baseline justify-between">
                    <p className="eyebrow text-ash">Cảm nhận của bạn</p>
                    <span className="text-[10px] tabular text-ash">
                        {comment.length}/2000
                    </span>
                </div>
                <textarea
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    maxLength={2000}
                    rows={5}
                    placeholder="Chia sẻ trải nghiệm với sản phẩm này — chất lượng, đóng gói, vận chuyển… (không bắt buộc)"
                    className="w-full border border-haze bg-card px-4 py-3 text-[15px] text-ink placeholder:text-ash focus:outline-none focus:border-ink transition-colors leading-relaxed"
                />
            </div>

            {/* Images */}
            <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                    <p className="eyebrow text-ash">Ảnh sản phẩm</p>
                    <span className="text-[10px] tabular text-ash">{images.length}/9</span>
                </div>
                <div className="flex flex-wrap gap-2">
                    {images.map((src) => (
                        <div key={src} className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                                src={src}
                                alt=""
                                className="h-20 w-20 object-cover border border-haze"
                            />
                            <button
                                type="button"
                                onClick={() => setImages((x) => x.filter((v) => v !== src))}
                                className="absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-ink text-bone hover:bg-rust"
                                aria-label="Xoá ảnh"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </div>
                    ))}
                    {images.length < 9 && (
                        <button
                            type="button"
                            onClick={() => imageInputRef.current?.click()}
                            className="inline-flex h-20 w-20 flex-col items-center justify-center gap-1 border border-dashed border-haze bg-bone text-ash hover:border-ink hover:text-ink transition-colors"
                            aria-label="Thêm ảnh"
                        >
                            <ImagePlus className="h-5 w-5" strokeWidth={1.5} />
                            <span className="text-[10px] uppercase tracking-[0.15em]">Thêm</span>
                        </button>
                    )}
                </div>
                <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleImages(e.target.files)}
                />
            </div>

            {/* Video */}
            <div className="space-y-3">
                <p className="eyebrow text-ash">Video (tuỳ chọn)</p>
                {videoUrl ? (
                    <div className="flex items-center justify-between border border-haze bg-card px-4 py-3">
                        <span className="inline-flex items-center gap-2 text-sm text-ink">
                            <Video className="h-4 w-4 text-ash" strokeWidth={1.5} />
                            Video đã thêm
                        </span>
                        <button
                            type="button"
                            onClick={() => setVideoUrl(undefined)}
                            className="text-xs text-rust hover:underline"
                        >
                            Gỡ video
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={() => videoInputRef.current?.click()}
                        className="inline-flex items-center gap-2 border border-dashed border-haze bg-bone px-4 py-3 text-sm text-ash hover:border-ink hover:text-ink transition-colors"
                    >
                        <Video className="h-4 w-4" strokeWidth={1.5} />
                        Thêm video
                    </button>
                )}
                <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/*"
                    className="hidden"
                    onChange={(e) => void handleVideo(e.target.files?.[0])}
                />
            </div>

            <button
                type="submit"
                disabled={m.isPending || busy}
                className="group inline-flex w-full items-center justify-center gap-2 bg-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
            >
                {(busy || m.isPending) && <Loader2 className="h-4 w-4 animate-spin" />}
                {busy ? 'Đang tải media…' : m.isPending ? 'Đang gửi…' : 'Gửi đánh giá'}
            </button>
        </form>
    );
}
