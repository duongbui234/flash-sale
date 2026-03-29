import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from 'src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PrismaService.name);
    constructor(private readonly configService: ConfigService) {
        const adapter = new PrismaPg({ connectionString: configService.getOrThrow<string>('DATABASE_URL') });
        super({
            adapter,
            log:
                configService.getOrThrow<string>('NODE_ENV') === 'production'
                    ? ['error']
                    : ['query', 'info', 'warn', 'error'],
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
