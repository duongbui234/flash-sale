import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CancelOrderDto {
    @ApiPropertyOptional({
        example: 'Đổi ý không mua nữa',
        description: 'Lý do cancel — optional, lưu vào OrderStatusHistory.reason',
    })
    @IsOptional()
    @IsString({ message: 'reason phải là chuỗi' })
    @MaxLength(500, { message: 'reason tối đa 500 ký tự' })
    reason?: string;
}
