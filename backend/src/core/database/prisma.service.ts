import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from 'src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PrismaService.name);
    constructor(private readonly configService: ConfigService) {
        // Pool config: default pg.Pool max=10 quá nhỏ cho backend này (cron outbox EVERY_SECOND
        // + N RabbitMQ consumers + N BullMQ workers + saga tx + search bootstrap + HTTP requests).
        // Pool exhaustion → Prisma $transaction "Unable to start a transaction in the given time" (P2028).
        // max=30 + connectionTimeout=10s đủ headroom cho dev; production có thể tune theo CPU + workload.
        const adapter = new PrismaPg({
            connectionString: configService.getOrThrow<string>('DATABASE_URL'),
            max: 30,
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 10_000,
        });
        const isProduction = configService.getOrThrow<string>('NODE_ENV') === 'production';

        super({
            adapter,
            log: isProduction ? ['error'] : ['query', 'info', 'warn', 'error'],
            ...(!isProduction
                ? {
                      transactionOptions: {
                          timeout: 5 * 60 * 1000, // 5 phút để debug trong development
                          maxWait: 10_000, // chờ tối đa 10s để bắt đầu transaction
                      },
                  }
                : {}),
        });
    }

    async onModuleInit() {
        await this.$connect();
        this.logger.log('Prisma connected to Database');
    }

    async onModuleDestroy() {
        await this.$disconnect();
    }
}
