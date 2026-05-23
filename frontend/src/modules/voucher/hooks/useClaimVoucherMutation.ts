import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import axios from 'axios';
import { voucherService } from '../services/voucher.service';
import { voucherKeys } from './useVouchersQuery';

// Map BE error code (xem backend/src/modules/voucher/constants/voucher-errors.ts) sang message tiếng Việt.
const ERROR_MESSAGES: Record<string, string> = {
    VOUCHER_ALREADY_CLAIMED: 'Bạn đã lưu voucher này',
    VOUCHER_EXPIRED: 'Voucher đã hết hạn',
    VOUCHER_EXHAUSTED: 'Voucher đã hết lượt',
    VOUCHER_NOT_FOUND: 'Voucher không tồn tại',
    VOUCHER_INACTIVE: 'Voucher đã bị tắt',
};

function extractErrorCode(err: unknown): string | undefined {
    if (!axios.isAxiosError(err)) return undefined;
    // BE trả NestException dạng { code, message } trong response.data.message hoặc response.data
    const data = err.response?.data as { code?: string; message?: { code?: string } } | undefined;
    return data?.code ?? data?.message?.code;
}

export function useClaimVoucherMutation() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (code: string) => voucherService.claim(code),
        onSuccess: () => {
            // Invalidate cả public list + wallet vì usageCount + wallet đều thay đổi.
            qc.invalidateQueries({ queryKey: voucherKeys.all });
            toast.success('Đã lưu voucher vào ví');
        },
        onError: (err) => {
            const code = extractErrorCode(err);
            toast.error(code && ERROR_MESSAGES[code] ? ERROR_MESSAGES[code] : 'Không claim được voucher');
        },
    });
}
