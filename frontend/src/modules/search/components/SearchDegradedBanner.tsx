import { AlertTriangle } from 'lucide-react';

/**
 * ES down → BE fallback Postgres FTS → set `degraded: true` in response body.
 */
export function SearchDegradedBanner() {
    return (
        <div className="mb-6 flex items-start gap-3 border border-amber-glow/40 bg-amber-glow/10 px-4 py-3 text-sm text-amber-glow">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span>
                Đang dùng chế độ tìm kiếm cơ bản. Kết quả có thể ít chính xác — thử lại sau ít phút.
            </span>
        </div>
    );
}
