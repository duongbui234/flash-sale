'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    createCampaignSchema,
    type CreateCampaignFormInput,
    type CreateCampaignFormValues,
} from '../schemas/create-campaign.schema';

// ============================================================================
// AdminCampaignForm — tạo campaign DRAFT (admin only).
// startTime / endTime dùng <input type="datetime-local"> (browser native, đủ
// dùng cho admin internal tool, không cần custom DateTimePicker).
// ============================================================================

interface AdminCampaignFormProps {
    onSubmit: (input: {
        name: string;
        slug: string;
        startTime: string;
        endTime: string;
        maxUserPerSku: number;
        queueBatchSize: number;
        queueIntervalMs: number;
    }) => Promise<void> | void;
    isSubmitting?: boolean;
}

export function AdminCampaignForm({ onSubmit, isSubmitting }: AdminCampaignFormProps) {
    const {
        register,
        handleSubmit,
        formState: { errors },
    } = useForm<CreateCampaignFormInput, undefined, CreateCampaignFormValues>({
        resolver: zodResolver(createCampaignSchema),
        defaultValues: {
            maxUserPerSku: 1,
            queueBatchSize: 50,
            queueIntervalMs: 5000,
        },
    });

    return (
        <form
            onSubmit={handleSubmit(async (values) => {
                await onSubmit({
                    name: values.name,
                    slug: values.slug,
                    startTime: new Date(values.startTime).toISOString(),
                    endTime: new Date(values.endTime).toISOString(),
                    maxUserPerSku: values.maxUserPerSku,
                    queueBatchSize: values.queueBatchSize,
                    queueIntervalMs: values.queueIntervalMs,
                });
            })}
            className="space-y-4"
        >
            <div className="space-y-1.5">
                <Label htmlFor="name">Tên campaign</Label>
                <Input id="name" {...register('name')} placeholder="Flash Sale 12.12" />
                {errors.name && <p className="text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div className="space-y-1.5">
                <Label htmlFor="slug">Slug (URL)</Label>
                <Input id="slug" {...register('slug')} placeholder="flash-sale-12-12" />
                {errors.slug && <p className="text-xs text-red-600">{errors.slug.message}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                    <Label htmlFor="startTime">Bắt đầu</Label>
                    <Input id="startTime" type="datetime-local" {...register('startTime')} />
                    {errors.startTime && <p className="text-xs text-red-600">{errors.startTime.message}</p>}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="endTime">Kết thúc</Label>
                    <Input id="endTime" type="datetime-local" {...register('endTime')} />
                    {errors.endTime && <p className="text-xs text-red-600">{errors.endTime.message}</p>}
                </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                    <Label htmlFor="maxUserPerSku">Max/user</Label>
                    <Input id="maxUserPerSku" type="number" min={1} max={100} {...register('maxUserPerSku')} />
                    {errors.maxUserPerSku && <p className="text-xs text-red-600">{errors.maxUserPerSku.message}</p>}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="queueBatchSize">Batch size</Label>
                    <Input id="queueBatchSize" type="number" min={1} max={1000} {...register('queueBatchSize')} />
                    {errors.queueBatchSize && (
                        <p className="text-xs text-red-600">{errors.queueBatchSize.message}</p>
                    )}
                </div>
                <div className="space-y-1.5">
                    <Label htmlFor="queueIntervalMs">Interval (ms)</Label>
                    <Input id="queueIntervalMs" type="number" min={1000} max={60_000} {...register('queueIntervalMs')} />
                    {errors.queueIntervalMs && (
                        <p className="text-xs text-red-600">{errors.queueIntervalMs.message}</p>
                    )}
                </div>
            </div>

            <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Đang tạo...' : 'Tạo campaign'}
            </Button>
        </form>
    );
}
