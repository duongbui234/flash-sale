import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    MaxLength,
    ValidateNested,
} from 'class-validator';

/**
 * Địa chỉ giao hàng — được lưu snapshot vào Order.shippingAddress (JSONB).
 * Format: trùng với type được expect khi read Order ra (recipientName, recipientPhone, ...).
 */
export class ShippingAddressDto {
    @ApiProperty({ example: 'Nguyễn Văn A', description: 'Tên người nhận' })
    @IsString({ message: 'recipientName phải là chuỗi' })
    @IsNotEmpty({ message: 'recipientName không được rỗng' })
    @MaxLength(100, { message: 'recipientName tối đa 100 ký tự' })
    recipientName!: string;

    @ApiProperty({ example: '0901234567', description: 'Số điện thoại VN (10 số, bắt đầu bằng 0)' })
    @IsString()
    @Matches(/^0\d{9}$/, {
        message: 'recipientPhone phải là số điện thoại VN hợp lệ (10 số, bắt đầu bằng 0)',
    })
    recipientPhone!: string;

    @ApiProperty({ example: '01', description: 'Mã tỉnh/thành phố (GSO Vietnam)' })
    @IsString()
    @IsNotEmpty()
    provinceCode!: string;

    @ApiProperty({
        example: '001',
        description: 'Mã quận/huyện (deprecated từ 7/2025 — VN bỏ cấp huyện)',
        required: false,
    })
    @IsOptional()
    @IsString()
    districtCode?: string;

    @ApiProperty({ example: '00001', description: 'Mã phường/xã' })
    @IsString()
    @IsNotEmpty()
    wardCode!: string;

    @ApiProperty({ example: '15 Lê Thánh Tông', description: 'Số nhà + tên đường' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    addressLine!: string;

    @ApiPropertyOptional({ example: 'Gọi trước khi giao', description: 'Ghi chú cho shipper' })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    note?: string;
}

/**
 * Body của POST /checkout.
 * Header `Idempotency-Key` được đọc riêng trong controller, KHÔNG nằm ở đây.
 */
export class CheckoutDto {
    @ApiProperty({ type: () => ShippingAddressDto, description: 'Địa chỉ giao hàng — snapshot vào Order' })
    @ValidateNested()
    @Type(() => ShippingAddressDto)
    shippingAddress!: ShippingAddressDto;

    @ApiPropertyOptional({
        example: 'WELCOME10',
        description: 'Mã giảm giá đơn (DEPRECATED — dùng couponCodes[]). Giữ 1 release cho backward compat.',
        deprecated: true,
    })
    @IsOptional()
    @IsString()
    @MaxLength(50)
    couponCode?: string;

    @ApiPropertyOptional({
        type: [String],
        example: ['WELCOME10', 'FREESHIP'],
        description: 'Danh sách coupon codes — platform / shop / shipping. Tối đa 20 codes.',
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(20)
    @IsString({ each: true })
    couponCodes?: string[];
}
