import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshTokenDto {
    @ApiProperty({ description: 'Refresh Token cần làm mới' })
    @IsString()
    @IsNotEmpty({ message: 'Refresh Token không được để trống' })
    refreshToken!: string;
}
