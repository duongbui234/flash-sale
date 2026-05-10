import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { NotificationChannel, NotificationType } from 'src/generated/prisma/client';

export class PreferenceItemDto {
    @ApiProperty({ enum: NotificationType })
    @IsEnum(NotificationType)
    type!: NotificationType;
    @ApiProperty({ enum: NotificationChannel })
    @IsEnum(NotificationChannel)
    channel!: NotificationChannel;
    @ApiProperty()
    @IsBoolean()
    enabled!: boolean;
}

export class UpdatePreferencesDto {
    @ApiProperty({ type: [PreferenceItemDto] })
    @IsArray()
    @ArrayMaxSize(50)
    @ValidateNested({ each: true })
    @Type(() => PreferenceItemDto)
    items!: PreferenceItemDto[];
}
