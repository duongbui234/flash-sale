import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsNumber, IsString } from "class-validator";

export class CreateProductDto {
    @ApiProperty({required: true, description: 'Tên sản phẩm'})
    @IsString()
    @IsNotEmpty({message: 'Tên sản phẩm không được để trống'})
    name!: string;

    @ApiProperty({required: true, description: 'Giá sản phẩm (VND)'})
    @IsNumber()
    @IsNotEmpty({message: 'Giá sản phẩm không được để trống'})
    price!: number;

    @ApiProperty({required: true, description: 'Mô tả sản phẩm'})
    @IsString()
    @IsNotEmpty({message: 'Mô tả sản phẩm không được để trống'})
    description!: string;
}