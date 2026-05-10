import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ListNotificationsQueryDto {
    @ApiProperty({ required: false })
    @IsOptional()
    @IsUUID()
    cursor?: string;

    @ApiProperty({ required: false, default: 20, minimum: 1, maximum: 50 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(50)
    limit: number = 20;

    @ApiProperty({ required: false, enum: ['all', 'unread'], default: 'all' })
    @IsOptional()
    @IsIn(['all', 'unread'])
    filter: 'all' | 'unread' = 'all';
}

export class NotificationItemDto {
    @ApiProperty() id!: string;
    @ApiProperty() type!: string;
    @ApiProperty() title!: string;
    @ApiProperty() body!: string;
    @ApiProperty({ type: Object }) metadata!: Record<string, unknown>;
    @ApiProperty() isRead!: boolean;
    @ApiProperty({ type: String, nullable: true }) readAt!: Date | null;
    @ApiProperty() createdAt!: Date;
}

export class ListNotificationsResponseDto {
    @ApiProperty({ type: [NotificationItemDto] }) items!: NotificationItemDto[];
    @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
    @ApiProperty() unreadCount!: number;
}
