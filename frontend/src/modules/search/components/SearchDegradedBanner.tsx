import { AlertTriangle } from 'lucide-react';

/**
 * ES down → BE fallback Postgres FTS → set `degraded: true` trong response body.
 * Banner báo cho user biết kết quả có thể ít chính xác hơn bình thường.
 */
export function SearchDegradedBanner() {
    return (
        <div className="mb-4 flex items-start gap-2 rounded-md border-l-4 border-yellow-400 bg-yellow-50 p-3 text-sm text-yellow-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
                Đang sử dụng chế độ tìm kiếm cơ bản. Kết quả có thể ít chính xác — thử lại sau ít phút.
            </span>
        </div>
    );
}
