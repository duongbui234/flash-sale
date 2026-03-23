import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsNumber, IsOptional, IsString, Min } from "class-validator";

export class CreateProductDto {
    @ApiProperty({ example: '123e4567-e89b-12d3-a456-426614174000' })
    @IsString()
    @IsNotEmpty({ message: 'Shop ID không được để trống' })
    shopId!: string;

    @ApiProperty({ example: 'iPhone 15 Pro Max' })
    @IsString()
    @IsNotEmpty({ message: 'Tên sản phẩm không được để trống' })
    name!: string;

    @ApiProperty({ example: 'Mô tả sản phẩm' })
    @IsString()
    @IsOptional()
    description?: string;

    @ApiProperty({ example: 100 })
    @IsNumber()
    @Min(0, { message: 'Giá sản phẩm phải lớn hơn hoặc bằng 0' })
    @IsNotEmpty({ message: 'Giá sản phẩm không được để trống' })
    price!: number;

    @ApiProperty({ example: 100 })
    @IsNumber()
    @Min(0, { message: 'Giá gốc sản phẩm phải lớn hơn hoặc bằng 0' })
    @IsNotEmpty({ message: 'Giá gốc sản phẩm không được để trống' })
    originalPrice!: number;
}