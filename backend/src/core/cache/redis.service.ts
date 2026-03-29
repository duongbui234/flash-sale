import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
    private redisClient!: Redis;
    private readonly logger = new Logger(RedisService.name);

    constructor(private readonly configService: ConfigService) {}

    async onModuleInit() {
        // Khởi tạo connection ioredis tại đây
        this.redisClient = new Redis({
            host: this.configService.getOrThrow<string>('REDIS_HOST'),
            port: this.configService.getOrThrow<number>('REDIS_PORT'),
            password: this.configService.get<string>('REDIS_PASSWORD'),
        });

        // Test kết nối
        await this.redisClient.set('test', 'connected');
        const value = await this.redisClient.get('test');
        this.logger.log(`Redis connected: ${value}`);
    }

    onModuleDestroy() {
        // Đóng connection khi tắt app (Gracefull shutdown)
        this.redisClient.quit();
    }

    // Lộ hàm getClient để các service khác gọi tới nếu cần dùng các hàm thuần của redis
    getClient(): Redis {
        return this.redisClient;
    }
}
