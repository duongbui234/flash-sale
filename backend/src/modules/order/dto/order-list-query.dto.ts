import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { OrderStatus } from 'src/generated/prisma/client';

// ============================================================================
// Cursor pagination query — cursor là base64-encoded JSON {id, createdAt}.
// Pattern Phase 5.7: composite cursor để phá tie-break khi nhiều order cùng ms.
//
// Usage client:
//   1. Lần đầu: GET /orders?limit=20
//   2. Response trả nextCursor (base64 string) + hasMore
//   3. Lần sau: GET /orders?cursor=<base64>&limit=20
// ============================================================================

export class OrderListQueryDto {
    @ApiPropertyOptional({
        description: 'Cursor pagination — base64 JSON từ response trước. Bỏ trống cho page đầu.',
    })
    @IsOptional()
    @IsString()
    cursor?: string;

    @ApiPropertyOptional({
        example: 20,
        description: 'Số lượng order/page. Min 1, max 100. Default 20.',
        minimum: 1,
        maximum: 100,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit?: number = 20;

    @ApiPropertyOptional({
        enum: OrderStatus,
        description: 'Filter theo status — optional. Bỏ trống → trả mọi status.',
    })
    @IsOptional()
    @IsEnum(OrderStatus, { message: 'status phải là 1 trong PENDING|PAID|PROCESSING|...' })
    @Transform(({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.toUpperCase() : value))
    status?: OrderStatus;

    @ApiProperty({ format: 'uuid', required: false, description: 'Filter orders theo groupId (multi-shop checkout)' })
    @IsOptional()
    @IsUUID('all')
    groupId?: string;
}

/**
 * Helper encode/decode cursor — re-export từ shared/utils nếu có. Phase 5.7
 * đã có cursor.ts utility. Để đơn giản Step 13, paste inline ở đây — sau này
 * extract chung nếu cần.
 */
export function encodeCursor(payload: { id: string; createdAt: Date }): string {
    return Buffer.from(JSON.stringify({ id: payload.id, createdAt: payload.createdAt.toISOString() })).toString(
        'base64url',
    );
}

export function decodeCursor(cursor: string): { id: string; createdAt: Date } | null {
    try {
        const json = Buffer.from(cursor, 'base64url').toString('utf-8');
        const parsed = JSON.parse(json) as { id: string; createdAt: string };
        return { id: parsed.id, createdAt: new Date(parsed.createdAt) };
    } catch {
        return null; // invalid cursor → caller throw 400
    }
}
