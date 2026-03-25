import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, Matches, MinLength } from 'class-validator';

export class RegisterDto {
    @ApiProperty({ example: 'nguyenvana@gmail.com' })
    @IsEmail({}, { message: 'Email không hợp lệ' })
    @IsNotEmpty({ message: 'Email không được để trống' })
    email!: string;

    @ApiProperty({ example: 'Strongpass123' })
    @IsString()
    @MinLength(8, { message: 'Mật khẩu phải có ít nhất 8 ký tự, chứa cả chữ lẫn số' })
    @IsNotEmpty({ message: 'Mật khẩu không được để trống' })
    @Matches(/^(?=.*[a-zA-Z])(?=.*\d)[A-Za-z\d@$!%*?&]{8,}$/, {
        message: 'Mật khẩu phải có ít nhất 8 ký tự, chứa cả chữ lẫn số',
    })
    password!: string;

    @ApiProperty({ example: 'Nguyễn Văn A' })
    @IsString()
    @IsNotEmpty({ message: 'Tên không được để trống' })
    name!: string;
}
