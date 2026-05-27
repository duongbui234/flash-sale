import { HttpException, HttpStatus } from '@nestjs/common';

export class ThrottlerException extends HttpException {
    constructor(
        public readonly limitName: string,
        public readonly resetMs: number,
    ) {
        super(
            {
                statusCode: HttpStatus.TOO_MANY_REQUESTS,
                message: `Rate limit exceeded for '${limitName}'. Retry after ${Math.ceil(resetMs / 1000)}s.`,
                error: 'Too Many Requests',
            },
            HttpStatus.TOO_MANY_REQUESTS,
        );
    }
}

export class RedisUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'RedisUnavailableError';
    }
}
