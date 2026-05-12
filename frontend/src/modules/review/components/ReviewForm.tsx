'use client';

import { useState } from 'react';
import type { ResponseDto } from '@flash-sale/shared-types';
import { apiClient } from '@/shared/lib/api';
import { env } from '@/config/env';
import { useCreateReviewMutation } from '../hooks/useCreateReviewMutation';

interface Props {
    productId: string;
    orderItemId: string;
    onDone?: () => void;
}

// Backend `generatePresignedPostPolicy` return 2 shape (Patch D — POST policy):
//  - new file:   { isDuplicate: false, fileObjectId, postURL, formData, objectKey }
//  - dedup hit:  { isDuplicate: true,  fileObjectId, url }
interface SignResponse {
    isDuplicate: boolean;
    fileObjectId: string;
    // POST policy branch:
    postURL?: string;
    formData?: Record<string, string>;
    objectKey?: string;
    // Dedup branch:
    url?: string;
}

async function sha256Hex(file: File): Promise<string> {
    const buf = await file.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

async function uploadFile(endpoint: 'review-image' | 'review-video', file: File): Promise<string> {
    const checksum = await sha256Hex(file);
    // apiClient interceptor đã unwrap response → giá trị trả về là envelope ResponseDto<SignResponse>.
    const envelope = (await apiClient.post(`/upload/${endpoint}`, {
        originalName: file.name,
        mimeType: file.type,
        size: file.size,
        checksum,
    })) as unknown as ResponseDto<SignResponse>;
    const r = envelope.data;

    if (r.isDuplicate && r.url) return r.url;

    // Patch D — POST policy upload. Build FormData từ fields MinIO trả về.
    // MinIO sẽ enforce content-length-range + Content-Type tại upload time;
    // 'file' field PHẢI đứng cuối theo S3 POST policy spec.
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

    // Derive object URL từ objectKey + MinIO public host
    return `${env.MINIO_URL}/${r.objectKey}`;
}

export function ReviewForm({ productId, orderItemId, onDone }: Props) {
    const [rating, setRating] = useState(5);
    const [comment, setComment] = useState('');
    const [images, setImages] = useState<string[]>([]);
    const [videoUrl, setVideoUrl] = useState<string | undefined>();
    const [busy, setBusy] = useState(false);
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
            className="space-y-4 bg-white p-5 rounded-2xl border"
        >
            <div>
                <div className="text-sm text-gray-600 mb-1">Chấm điểm</div>
                <div className="flex gap-1 text-3xl text-yellow-400">
                    {[1, 2, 3, 4, 5].map((i) => (
                        <button type="button" key={i} onClick={() => setRating(i)}>
                            {i <= rating ? '★' : '☆'}
                        </button>
                    ))}
                </div>
            </div>
            <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder="Chia sẻ trải nghiệm của bạn (không bắt buộc)"
                className="w-full border rounded p-3"
            />
            <div>
                <label className="text-sm text-gray-600 block mb-1">Ảnh ({images.length}/9)</label>
                <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => void handleImages(e.target.files)}
                />
                <div className="flex flex-wrap gap-2 mt-2">
                    {images.map((src) => (
                        <div key={src} className="relative">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={src} alt="" className="w-20 h-20 object-cover rounded" />
                            <button
                                type="button"
                                onClick={() => setImages((x) => x.filter((v) => v !== src))}
                                className="absolute -top-1 -right-1 bg-white border rounded-full text-xs px-1"
                            >
                                ✕
                            </button>
                        </div>
                    ))}
                </div>
            </div>
            <div>
                <label className="text-sm text-gray-600 block mb-1">
                    Video {videoUrl ? '(đã chọn)' : '(tuỳ chọn)'}
                </label>
                <input
                    type="file"
                    accept="video/*"
                    onChange={(e) => void handleVideo(e.target.files?.[0])}
                />
                {videoUrl && (
                    <button
                        type="button"
                        onClick={() => setVideoUrl(undefined)}
                        className="text-xs text-red-500 ml-2"
                    >
                        Bỏ video
                    </button>
                )}
            </div>
            <button
                disabled={m.isPending || busy}
                className="w-full bg-orange-500 text-white rounded py-3 font-semibold disabled:opacity-60"
            >
                {busy ? 'Đang tải media…' : m.isPending ? 'Đang gửi…' : 'Gửi đánh giá'}
            </button>
        </form>
    );
}
