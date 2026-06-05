import { describe, it, expect } from '@jest/globals';
import { MockSigner } from './mock.signer';

const SECRET = 'test-secret-1234567890';

describe('MockSigner', () => {
    describe('constructor', () => {
        it('throws when secret is too short', () => {
            expect(() => new MockSigner('short')).toThrow('MockSigner requires secret >= 10 chars');
        });

        it('throws when secret is empty', () => {
            expect(() => new MockSigner('')).toThrow('MockSigner requires secret >= 10 chars');
        });

        it('constructs with valid secret', () => {
            expect(() => new MockSigner(SECRET)).not.toThrow();
        });
    });

    describe('sign', () => {
        const signer = new MockSigner(SECRET);

        it('produces a 64-char hex string (SHA256)', () => {
            const sig = signer.sign({ mock_TxnRef: 'p1', mock_Amount: '100' });
            expect(sig).toMatch(/^[a-f0-9]{64}$/);
        });

        it('sorts fields alphabetically before hashing', () => {
            const sig1 = signer.sign({ b_field: 'B', a_field: 'A' });
            const sig2 = signer.sign({ a_field: 'A', b_field: 'B' });
            expect(sig1).toBe(sig2);
        });

        it('filters out empty-string values', () => {
            const sig1 = signer.sign({ a: 'A', b: '' });
            const sig2 = signer.sign({ a: 'A' });
            expect(sig1).toBe(sig2);
        });
    });

    describe('verify', () => {
        const signer = new MockSigner(SECRET);

        it('returns false when mock_SecureHash missing', () => {
            expect(signer.verify({ mock_TxnRef: 'p1' })).toBe(false);
        });

        it('returns false when hash has wrong length', () => {
            expect(signer.verify({ mock_TxnRef: 'p1', mock_SecureHash: 'abc123' })).toBe(false);
        });

        it('returns true for valid signature', () => {
            const payload = { mock_TxnRef: 'p1', mock_Amount: '1000' };
            const sig = signer.sign(payload);
            expect(signer.verify({ ...payload, mock_SecureHash: sig })).toBe(true);
        });

        it('returns false for tampered payload', () => {
            const payload = { mock_TxnRef: 'p1', mock_Amount: '1000' };
            const sig = signer.sign(payload);
            expect(signer.verify({ mock_TxnRef: 'p1', mock_Amount: '9999', mock_SecureHash: sig })).toBe(false);
        });

        it('accepts uppercase hash (case-insensitive compare)', () => {
            const payload = { mock_TxnRef: 'p1', mock_Amount: '500' };
            const sig = signer.sign(payload).toUpperCase();
            expect(signer.verify({ ...payload, mock_SecureHash: sig })).toBe(true);
        });
    });
});
