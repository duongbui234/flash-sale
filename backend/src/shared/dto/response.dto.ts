import { ApiProperty } from '@nestjs/swagger';

export class ResponseDto<T> {
    @ApiProperty({ example: true })
    success: boolean;

    @ApiProperty({ description: 'Dữ liệu trả về' })
    data: T;

    @ApiProperty({ required: true, description: 'Thông báo', example: 'Thao tác thành công' })
    msg: string;

    constructor(success: boolean, data: T, msg: string) {
        this.success = success;
        this.data = data;
        this.msg = msg;
    }

    static success<T>(data: T, msg: string = 'Thành công'): ResponseDto<T> {
        return new ResponseDto<T>(true, data, msg);
    }

    static error<T>(data: T, msg: string = 'Thất bại'): ResponseDto<T> {
        return new ResponseDto<T>(false, data, msg);
    }
}
