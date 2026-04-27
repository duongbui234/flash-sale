import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ShipOrderDto {
    @ApiProperty({
        example: 'GHN-VN12345678',
        description: 'Mã vận đơn từ carrier (Giao Hàng Nhanh, GHTK, Viettel Post, ...)',
    })
    @IsString({ message: 'trackingNumber phải là chuỗi' })
    @IsNotEmpty({ message: 'trackingNumber không được rỗng' })
    @MaxLength(100, { message: 'trackingNumber tối đa 100 ký tự' })
    trackingNumber!: string;

    @ApiProperty({
        example: 'GHN',
        description: 'Tên carrier (GHN | GHTK | VTPOST | JNT | ...)',
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(50)
    provider!: string;

    @ApiPropertyOptional({
        example: 'Giao trong 3-5 ngày làm việc',
        description: 'Ghi chú từ seller về shipment',
    })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    note?: string;
}
