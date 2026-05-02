import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from 'src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PrismaService.name);
    constructor(private readonly configService: ConfigService) {
        const adapter = new PrismaPg({ connectionString: configService.getOrThrow<string>('DATABASE_URL') });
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
