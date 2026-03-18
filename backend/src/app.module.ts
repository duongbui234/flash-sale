import { Module } from '@nestjs/common';
import { RedisModule } from './common/redis/redis.module';

@Module({
  imports: [RedisModule],
  controllers: [],
  providers: [],
})
export class AppModule {}
