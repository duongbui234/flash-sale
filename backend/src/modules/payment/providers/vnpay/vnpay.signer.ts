import * as crypto from 'crypto';
import type { VNPayPaymentParams, VNPayRefundParams } from './vnpay.types';

// VNPaySigner — pure HMAC-SHA512 class. NO I/O, easy to test.
//
// 5 encoding rules (KHÔNG ĐƯỢC SAI):
//   1. Sort keys alphabetical (case-sensitive)
//   2. Filter empty/null values BEFORE sign
//   3. URL-encode value bằng encodeURIComponent (space → %20, NOT '+')
//   4. Concat key1=value1&key2=value2 (no leading '?')
//   5. HMAC-SHA512 với hashSecret, output hex lowercase
export class VNPaySigner {
    constructor(private readonly hashSecret: string) {
        if (!hashSecret || hashSecret.length < 4) {
            throw new Error('VNPaySigner requires non-trivial hashSecret');
        }
    }

    // Build signed redirect URL — used in createPayment
    buildPaymentUrl(baseUrl: string, params: VNPayPaymentParams): string {
        const filtered = this.filterEmpty(params as Record<string, string | undefined>);
        const sortedEntries = this.sortAlphabetical(filtered);
        const queryString = this.buildQueryString(sortedEntries);
        const hash = crypto.createHmac('sha512', this.hashSecret).update(queryString, 'utf-8').digest('hex');

        return `${baseUrl}?${queryString}&vnp_SecureHash=${hash}&vnp_SecureHashType=HmacSHA512`;
    }

    // Verify webhook payload HMAC — return false nếu signature sai
    verifyHmac(payload: Record<string, string>): boolean {
        const receivedHash = payload['vnp_SecureHash'];
        if (!receivedHash || !/^[a-f0-9]{128}$/i.test(receivedHash)) {
            return false;
        }

        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { vnp_SecureHash, vnp_SecureHashType, ...rest } = payload;
        const computed = this.computeHmac(rest);

        // Constant-time compare để tránh timing attack
        try {
            return crypto.timingSafeEqual(
                Buffer.from(receivedHash.toLowerCase(), 'utf-8'),
                Buffer.from(computed.toLowerCase(), 'utf-8'),
            );
        } catch {
            return false;
        }
    }

    // Build refund request body với HMAC pipe-delimited (KHÁC payment URL)
    buildRefundPayload(params: VNPayRefundParams): VNPayRefundParams & { vnp_SecureHash: string } {
        const dataToHash = [
            params.vnp_RequestId,
            params.vnp_Version,
            params.vnp_Command,
            params.vnp_TmnCode,
            params.vnp_TransactionType,
            params.vnp_TxnRef,
            params.vnp_Amount,
            params.vnp_TransactionNo,
            params.vnp_TransactionDate,
            params.vnp_CreateBy,
            params.vnp_CreateDate,
            params.vnp_IpAddr,
            params.vnp_OrderInfo,
        ].join('|');

        const hash = crypto.createHmac('sha512', this.hashSecret).update(dataToHash, 'utf-8').digest('hex');

        return { ...params, vnp_SecureHash: hash };
    }

    // Format Date → "yyyyMMddHHmmss" trong UTC+7 (Asia/Ho_Chi_Minh)
    static formatVNDate(date: Date): string {
        const utcMs = date.getTime();
        const vnMs = utcMs + 7 * 60 * 60 * 1000;
        const vn = new Date(vnMs);

        const pad = (n: number) => n.toString().padStart(2, '0');
        return (
            vn.getUTCFullYear().toString() +
            pad(vn.getUTCMonth() + 1) +
            pad(vn.getUTCDate()) +
            pad(vn.getUTCHours()) +
            pad(vn.getUTCMinutes()) +
            pad(vn.getUTCSeconds())
        );
    }

    // Re-compute HMAC từ payload (cho verifyHmac)
    private computeHmac(payload: Record<string, string>): string {
        const filtered = this.filterEmpty(payload);
        const sorted = this.sortAlphabetical(filtered);
        const qs = this.buildQueryString(sorted);
        return crypto.createHmac('sha512', this.hashSecret).update(qs, 'utf-8').digest('hex');
    }

    private filterEmpty(params: Record<string, string | undefined>): Record<string, string> {
        return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v != null)) as Record<
            string,
            string
        >;
    }

    private sortAlphabetical(params: Record<string, string>): [string, string][] {
        return Object.entries(params).sort(([a], [b]) => {
            if (a < b) return -1;
            if (a > b) return 1;
            return 0;
        });
    }

    private buildQueryString(sortedEntries: [string, string][]): string {
        return sortedEntries.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    }
}
