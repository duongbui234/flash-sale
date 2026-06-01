import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { SanitizePlain, SanitizeRich } from 'src/common/sanitize/sanitize.decorators';
import {
    IsArray,
    IsInt,
    IsNotEmpty,
    IsNumber,
    IsObject,
    IsOptional,
    IsString,
    IsUUID,
    Min,
    ValidateNested,
} from 'class-validator';

// DTO con: Thuộc tính (Màu sắc, Size...)
export class CreateAttributeDto {
    @ApiProperty({ example: 'Màu sắc' })
    @IsString()
    @IsNotEmpty()
    name!: string;

    @ApiProperty({ example: 0 })
    @IsInt()
    @IsOptional()
    position?: number;

    @ApiProperty({ example: ['Đỏ', 'Xanh', 'Đen'] })
    @IsArray()
    @IsString({ each: true })
    @IsNotEmpty({ each: true })
    values!: string[];
}

// DTO con: SKU (biến thể cụ thể)
export class CreateSkuDto {
    @ApiProperty({ example: 'IP15-RED-128' })
    @IsString()
    @IsNotEmpty()
    sku!: string;

    @ApiProperty({ example: 25000000 })
    @IsNumber()
    @Min(0)
    price!: number;

    @ApiProperty({ example: 27000000 })
    @IsNumber()
    @Min(0)
    originalPrice!: number;

    @ApiProperty({ example: { 'Màu sắc': 'Đỏ', 'Dung lượng': '128GB' } })
    @IsObject()
    @IsNotEmpty()
    attributes!: Record<string, string>;

    @ApiProperty({ example: 50 })
    @IsInt()
    @Min(0)
    stock!: number;
}

// DTO chính
export class CreateProductDto {
    @ApiProperty({
        example: 'shop-uuid',
        description: 'Chỉ ADMIN cần truyền, SELLER tự resolve từ JWT',
        required: false,
    })
    @IsString()
    @IsOptional()
    shopId?: string;
    @ApiProperty({ example: 'iPhone 15 Pro Max' })
    @SanitizePlain()
    @IsString()
    @IsNotEmpty({ message: 'Tên sản phẩm không được để trống' })
    name!: string;

    @ApiProperty({ example: 'Mô tả sản phẩm' })
    @SanitizeRich()
    @IsString()
    @IsOptional()
    description?: string;

    // Bắt buộc theo Phase 8.11 — seller phải gán product vào 1 category leaf để hỗ trợ
    // browse + filter. UUID tham chiếu Category.id (đã có sẵn từ Phase 5.4).
    @ApiProperty({ example: 'cat-uuid', description: 'Category UUID (bắt buộc)' })
    @IsUUID('all', { message: 'categoryId phải là UUID hợp lệ' })
    @IsNotEmpty({ message: 'Vui lòng chọn danh mục cho sản phẩm' })
    categoryId!: string;

    @ApiProperty({ type: [CreateAttributeDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CreateAttributeDto)
    attributes!: CreateAttributeDto[];

    @ApiProperty({ type: [CreateSkuDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CreateSkuDto)
    skus!: CreateSkuDto[];
}
