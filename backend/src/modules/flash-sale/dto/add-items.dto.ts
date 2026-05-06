import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsInt,
    IsNumberString,
    IsUUID,
    Min,
    ValidateNested,
} from 'class-validator';

// ============================================================================
// AddItemsDto — thêm 1 hoặc nhiều SKU vào 1 campaign DRAFT.
//
// flashSalePrice gửi dạng string (decimal) — tránh float precision loss khi
// JSON.parse number. Service layer sẽ Decimal-construct.
// ============================================================================

export class FlashSaleItemInputDto {
    @ApiProperty({ example: '01926d34-7e8b-7c2a-bf4c-2f0a8c9f1234', description: 'ProductSku.id' })
    @IsUUID('all')
    skuId!: string;

    @ApiProperty({
        example: '99000.00',
        description: 'Giá Flash Sale, dạng string decimal (số dương). Phải nhỏ hơn ProductSku.price.',
    })
    @IsNumberString({ no_symbols: true }, { message: 'flashSalePrice phải là decimal string' })
    flashSalePrice!: string;

    @ApiProperty({ example: 100, description: 'Số lượng phân bổ cho campaign này' })
    @IsInt()
    @Min(1)
    allocatedStock!: number;
}

export class AddItemsDto {
    @ApiProperty({ type: [FlashSaleItemInputDto] })
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(500)
    @ValidateNested({ each: true })
    @Type(() => FlashSaleItemInputDto)
    items!: FlashSaleItemInputDto[];
}
