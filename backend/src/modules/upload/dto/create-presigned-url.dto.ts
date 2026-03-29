import { IsEnum, IsInt, IsNotEmpty, IsString, Min } from 'class-validator';
import { FILE_TYPE } from 'src/core/storage/minio.constants';
import type { FileType } from 'src/core/storage/minio.constants';

export class CreatePresignedUrlDto {
    @IsEnum(FILE_TYPE, { message: 'Loại file không hợp lệ' })
    type!: FileType;

    @IsString()
    @IsNotEmpty()
    originalName!: string;

    @IsString()
    @IsNotEmpty()
    mimeType!: string;

    @IsInt()
    @Min(1)
    size!: number;

    @IsString()
    @IsNotEmpty()
    checksum!: string;
}
