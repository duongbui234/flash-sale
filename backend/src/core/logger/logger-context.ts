import { RequestContext } from 'src/common/middleware/request-context';

const LOG_LEVELS = ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'] as const;

/** Ngưỡng log đọc từ LOG_LEVEL (mặc định info). Giá trị lạ → info, không để winston nhận level không tồn tại. */
export function resolveLogLevel(raw: string | undefined = process.env.LOG_LEVEL): string {
    const level = raw?.trim().toLowerCase();
    return level && (LOG_LEVELS as readonly string[]).includes(level) ? level : 'info';
}

/**
 * defaultMeta có getter: winston gọi Object.assign(info, defaultMeta) ĐỒNG BỘ ngay trong
 * logger.log(), tức là tại chỗ gọi và trong AsyncLocalStorage của request đó. Nhờ vậy mọi
 * dòng log (kể cả 92 class dùng Nest Logger) tự có correlationId, kể cả khi stream của
 * winston bị nghẽn và format chạy muộn. Ngoài request (job, consumer, lúc khởi động)
 * getter trả undefined và JSON bỏ trường này.
 * Với logger.info(msg, meta), meta ghi đè defaultMeta: correlationId truyền tay vẫn được giữ.
 */
export const requestContextMeta = {
    get correlationId(): string | undefined {
        return RequestContext.get()?.correlationId;
    },
};
