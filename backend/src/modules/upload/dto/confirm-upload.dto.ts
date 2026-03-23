import { IsEnum, IsNotEmpty, IsString } from 'class-validator';
import { FILE_TYPE } from 'src/common/minio/minio.constants';
import type { FileType } from 'src/common/minio/minio.constants';

export class ConfirmUploadDto {
    @IsString()
    @IsNotEmpty()
    fileObjectId!: string;

    @IsEnum(FILE_TYPE, { message: 'Loại entity không hợp lệ' })
    entityType!: FileType;

    @IsString()
    @IsNotEmpty()
    entityId!: string;
}
