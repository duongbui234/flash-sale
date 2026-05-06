import { z } from 'zod';

// ============================================================================
// CreateCampaign + AddItems zod schemas — đồng bộ với backend DTO + DB CHECK.
// ============================================================================

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const createCampaignSchema = z
    .object({
        name: z.string().min(3, 'Tên ≥ 3 ký tự').max(255),
        slug: z
            .string()
            .min(3)
            .max(255)
            .regex(SLUG_REGEX, 'Slug phải kebab-case (chữ thường, số, dấu gạch nối)'),
        startTime: z.string().min(1, 'Vui lòng nhập thời gian bắt đầu'),
        endTime: z.string().min(1, 'Vui lòng nhập thời gian kết thúc'),
        maxUserPerSku: z.coerce.number().int().min(1).max(100).default(1),
        queueBatchSize: z.coerce.number().int().min(1).max(1000).default(50),
        queueIntervalMs: z.coerce.number().int().min(1000).max(60_000).default(5000),
    })
    .refine((d) => new Date(d.startTime).getTime() < new Date(d.endTime).getTime(), {
        path: ['endTime'],
        message: 'endTime phải lớn hơn startTime',
    });

export type CreateCampaignFormInput = z.input<typeof createCampaignSchema>;
export type CreateCampaignFormValues = z.output<typeof createCampaignSchema>;

export const addItemSchema = z.object({
    skuId: z.string().uuid('skuId phải là UUID'),
    flashSalePrice: z
        .string()
        .regex(/^\d+(\.\d+)?$/, 'Giá phải là số dương')
        .refine((v) => Number(v) > 0, 'Giá phải > 0'),
    allocatedStock: z.coerce.number().int().min(1, 'Phân bổ ≥ 1'),
});

export const addItemsSchema = z.object({
    items: z.array(addItemSchema).min(1, 'Phải có ít nhất 1 item'),
});

export type AddItemFormValues = z.infer<typeof addItemSchema>;
export type AddItemsFormValues = z.infer<typeof addItemsSchema>;
