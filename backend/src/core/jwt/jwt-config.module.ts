import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, type JwtSignOptions } from '@nestjs/jwt';

@Global() // ← Đăng ký 1 lần, dùng mọi nơi
@Module({
    imports: [
        JwtModule.registerAsync({
            inject: [ConfigService],
            useFactory: (configService: ConfigService) => ({
                secret: configService.getOrThrow<string>('JWT_SECRET'),
                signOptions: { expiresIn: configService.get<JwtSignOptions['expiresIn']>('JWT_ACCESS_EXP') },
            }),
        }),
    ],
    exports: [JwtModule], // ← Export để module khác dùng
})
export class JwtConfigModule {}
