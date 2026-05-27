import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { PrismaModule } from '../core/database/prisma.module';
import { RedisModule } from '../core/cache/redis.module';
import { SearchModule } from '../modules/search/search.module';
import { MessagingModule } from '../modules/messaging/messaging.module';

import { HealthController } from './health.controller';
import { RabbitMqHealthIndicator } from './rabbitmq.health';

@Module({
    imports: [TerminusModule, PrismaModule, RedisModule, SearchModule, MessagingModule],
    controllers: [HealthController],
    providers: [RabbitMqHealthIndicator],
})
export class HealthModule {}
