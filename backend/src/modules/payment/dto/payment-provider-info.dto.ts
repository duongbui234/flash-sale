import { ApiProperty } from '@nestjs/swagger';

// DTO trả về cho endpoint GET /payments/providers — liệt kê các provider khả dụng cho FE
export class PaymentProviderInfoDto {
    @ApiProperty({ enum: ['VNPAY', 'MOMO', 'MOCK'] })
    name!: 'VNPAY' | 'MOMO' | 'MOCK';

    @ApiProperty({ description: 'Tên hiển thị cho user' })
    displayName!: string;

    @ApiProperty({ description: 'Logo URL — relative path tới /public hoặc CDN' })
    logoUrl!: string;

    @ApiProperty({ description: 'Provider có sẵn dùng không (luôn true ở Phase 8.7)' })
    enabled!: boolean;
}
