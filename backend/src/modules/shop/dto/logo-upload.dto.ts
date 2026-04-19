import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString, Min } from 'class-validator';

// Xin presigned URL để upload logo. Không cần truyền type/entityType — service tự gắn FILE_TYPE.SHOP_LOGO.
export class RequestLogoUploadDto {
    @ApiProperty({ example: 'logo.png' })
    @IsString()
    @IsNotEmpty()
    originalName!: string;

    @ApiProperty({ example: 'image/png' })
    @IsString()
    @IsNotEmpty()
    mimeType!: string;

    @ApiProperty({ example: 102400 })
    @IsInt()
    @Min(1)
    size!: number;

    @ApiProperty({ example: 'a3f0c9...' })
    @IsString()
    @IsNotEmpty()
    checksum!: string;
}

// Xác nhận logo đã upload xong và gắn vào shop.
export class ConfirmLogoDto {
    @ApiProperty({ example: 'uuid-of-file-object' })
    @IsString()
    @IsNotEmpty()
    fileObjectId!: string;
}
