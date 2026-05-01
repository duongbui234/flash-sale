import * as crypto from 'crypto';

// MockSigner — HMAC-SHA256 (đơn giản hơn VNPay's SHA512)
// Đủ để chứng minh signature flow ở mock, không phải security-grade
export class MockSigner {
    constructor(private readonly secret: string) {
        if (!secret || secret.length < 10) {
            throw new Error('MockSigner requires secret >= 10 chars');
        }
    }

    sign(payload: Record<string, string>): string {
        const filtered = Object.entries(payload).filter(([, v]) => v !== '' && v != null);
        const sorted = filtered.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        const qs = sorted.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
        return crypto.createHmac('sha256', this.secret).update(qs, 'utf-8').digest('hex');
    }

    verify(payload: Record<string, string>): boolean {
        const received = payload['mock_SecureHash'];
        if (!received || !/^[a-f0-9]{64}$/i.test(received)) return false;

        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { mock_SecureHash, ...rest } = payload;
        const computed = this.sign(rest);

        try {
            return crypto.timingSafeEqual(
                Buffer.from(received.toLowerCase(), 'utf-8'),
                Buffer.from(computed.toLowerCase(), 'utf-8'),
            );
        } catch {
            return false;
        }
    }
}
