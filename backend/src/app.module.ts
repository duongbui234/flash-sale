import { Module } from '@nestjs/common';
import { RedisModule } from './common/redis/redis.module';
import { AuthModule } from './modules/auth/auth.module';
import { PrismaModule } from './common/prisma/prisma.module';

@Module({
  imports: [RedisModule, AuthModule, PrismaModule],
  controllers: [],
  providers: [],
})
export class AppModule {}
