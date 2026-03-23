import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

@Global() // ← Đăng ký 1 lần, dùng mọi nơi
@Module({
  imports: [
    JwtModule.register({
        secret: process.env.JWT_SECRET,
        signOptions: { expiresIn: '15m' },
    }),
  ],
  exports: [JwtModule], // ← Export để module khác dùng
})
export class JwtConfigModule {}
