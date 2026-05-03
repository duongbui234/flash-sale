import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class RejectRefundRequestDto {
    @ApiProperty({ minLength: 10, maxLength: 500 })
    @IsString()
    @Length(10, 500)
    adminNote!: string;
}
