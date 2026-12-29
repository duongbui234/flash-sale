// ============================================================================
// NEST_WORKERS_OFF — tắt từng worker chạy ngầm khi chuyển dần sang backend Go
// (strangler). Giá trị: danh sách tên worker cách nhau dấu phẩy, mặc định rỗng
// = mọi worker chạy y như trước. Tên dùng chung với GO_WORKERS_ON bên Go để một
// tên chỉ đúng một worker ở cả hai bên.
//
// - Consumer: module loại provider consumer khỏi `providers` lúc nạp
//   → Golevelup không thấy handler, không subscribe queue. Bộ xử lý BullMQ cũng vậy.
// - Cron / outbox publisher: dòng đầu mỗi nhịp `if (isWorkerOff(...)) return;`
//   → không truy vấn, không lấy khoá.
//
// Env đọc MỘT lần (lần gọi đầu) → đổi cờ phải restart app. Lần gọi đầu xảy ra
// lúc import module có consumer, TRƯỚC ConfigModule, nên chỉ thấy env thật hoặc
// `.env` do `dotenv/config` trong main.ts nạp — KHÔNG đặt cờ trong
// `.env.<NODE_ENV>`. Tên lạ do Joi chặn lúc boot (config/env.validation.ts).
// ============================================================================

export const WORKER_NAMES = [
    'outbox-publisher',
    'outbox-cleanup',
    'idempotency-cleanup',
    'review-aggregation',
    'product-view',
    'search-sync',
    'search-category-moved',
    'search-log-partition',
    'search-popular',
    'file-gc',
    // SP4b — worker giao dịch. stock-reservation chỉ có ở Nest tới SP5.
    'stock-reservation',
    'order-expiry',
    'payment-expiry',
    'order-auto-complete',
    // SP5 — flash sale: bộ xử lý BullMQ (nạp sẵn, mở bán, phát vé, kết thúc) và gauge Prometheus.
    'flash-sale',
    'flash-sale-metrics',
    // SP6 — thông báo: cả hai consumer (orders.events và review.events) nằm chung một class.
    'notification-dispatch',
] as const;

export type WorkerName = (typeof WORKER_NAMES)[number];

/** Tách danh sách: cắt khoảng trắng hai đầu, bỏ phần tử rỗng. */
export function parseWorkerList(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0);
}

/** Các tên trong danh sách không thuộc WORKER_NAMES (rỗng = hợp lệ). */
export function unknownWorkerNames(value: string | undefined): string[] {
    const known: readonly string[] = WORKER_NAMES;
    return parseWorkerList(value).filter((name) => !known.includes(name));
}

let disabledWorkers: ReadonlySet<string> | undefined;

/** true nếu worker có tên trong NEST_WORKERS_OFF. */
export function isWorkerOff(name: WorkerName): boolean {
    disabledWorkers ??= new Set(parseWorkerList(process.env.NEST_WORKERS_OFF));
    return disabledWorkers.has(name);
}
