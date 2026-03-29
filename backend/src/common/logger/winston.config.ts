// c:\laragon\www\flash-sale\backend\src\common\logger\winston.config.ts
import { utilities as nestWinstonUtils } from 'nest-winston';
import * as winston from 'winston';

export const winstonConfig = {
    transports: [
        new winston.transports.Console({
            format: winston.format.combine(
                winston.format.timestamp(),
                winston.format.ms(),
                process.env.NODE_ENV === 'development'
                    ? nestWinstonUtils.format.nestLike('FlashSale', { prettyPrint: true })
                    : winston.format.json(),
            ),
        }),
        // File transports — luôn bật để dev có thể test
        new winston.transports.File({
            filename: 'logs/error.log',
            level: 'error',
            maxsize: 10 * 1024 * 1024, // 10MB → rotate file mới
            maxFiles: 5,
            format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
        }),
        new winston.transports.File({
            filename: 'logs/combined.log',
            maxsize: 50 * 1024 * 1024, // 50MB
            maxFiles: 10,
            format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
        }),
    ],
};
