import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller';
import { PrismaModule } from '../core/database/prisma.module';
import { RedisModule } from '../core/cache/redis.module';

@Module({
    imports: [TerminusModule, PrismaModule, RedisModule],
    controllers: [HealthController],
})
export class HealthModule {}
