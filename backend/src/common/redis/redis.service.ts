import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
    private redisClient!: Redis;

    async onModuleInit() {
        // Khởi tạo connection ioredis tại đây
        // URL connection lấy từ biến môi trường process.env.REDIS_URL
        this.redisClient = new Redis({
            host: process.env.REDIS_HOST || 'localhost',
            port: Number(process.env.REDIS_PORT) || 6379,
            ...(process.env.REDIS_PASSWORD && { password: process.env.REDIS_PASSWORD }),
        });

        // Test kết nối
        await this.redisClient.set('test', 'connected');
        const value = await this.redisClient.get('test');
        console.log('Redis connected:', value);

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