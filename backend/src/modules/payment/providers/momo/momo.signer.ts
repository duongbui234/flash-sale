import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

// MoMoSigner — pure HMAC-SHA256 class. KHÔNG I/O, dễ test.
//
// Khác VNPay (sort alphabetical + URL-encode), MoMo dùng raw string với danh sách
// field cố định theo từng API, KHÔNG URL-encode value, ghép key=value bằng '&'.
//
// Mọi method nhận secretKey qua tham số (signer pure, không phụ thuộc config).
@Injectable()
export class MoMoSigner {
    // Ký request createPayment.
    // Raw string format (alphabetical, fixed fields theo docs MoMo v2):
    //   accessKey={accessKey}&amount={amount}&extraData={extraData}&ipnUrl={ipnUrl}
    //   &orderId={orderId}&orderInfo={orderInfo}&partnerCode={partnerCode}
    //   &redirectUrl={redirectUrl}&requestId={requestId}&requestType={requestType}
    signCreatePayment(
        payload: {
            accessKey: string;
            amount: string;
            extraData: string;
            ipnUrl: string;
            orderId: string;
            orderInfo: string;
            partnerCode: string;
            redirectUrl: string;
            requestId: string;
            requestType: string;
        },
        secretKey: string,
    ): string {
        const rawString =
            `accessKey=${payload.accessKey}` +
            `&amount=${payload.amount}` +
            `&extraData=${payload.extraData}` +
            `&ipnUrl=${payload.ipnUrl}` +
            `&orderId=${payload.orderId}` +
            `&orderInfo=${payload.orderInfo}` +
            `&partnerCode=${payload.partnerCode}` +
            `&redirectUrl=${payload.redirectUrl}` +
            `&requestId=${payload.requestId}` +
            `&requestType=${payload.requestType}`;

        return this.hmac(rawString, secretKey);
    }

    // Verify signature của IPN webhook.
    // Raw string KHÁC createPayment — KHÔNG có ipnUrl/redirectUrl/requestType,
    // CÓ thêm message/orderType/payType/responseTime/resultCode/transId.
    //
    // Dùng crypto.timingSafeEqual để chống timing attack.
    verifyIpnSignature(
        payload: {
            accessKey: string;
            amount: string | number;
            extraData: string;
            message: string;
            orderId: string;
            orderInfo: string;
            orderType: string;
            partnerCode: string;
            payType: string;
            requestId: string;
            responseTime: string | number;
            resultCode: string | number;
            transId: string | number;
        },
        secretKey: string,
        signature: string,
    ): boolean {
        if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) {
            // HMAC-SHA256 hex luôn 64 ký tự
            return false;
        }

        const rawString =
            `accessKey=${payload.accessKey}` +
            `&amount=${payload.amount}` +
            `&extraData=${payload.extraData}` +
            `&message=${payload.message}` +
            `&orderId=${payload.orderId}` +
            `&orderInfo=${payload.orderInfo}` +
            `&orderType=${payload.orderType}` +
            `&partnerCode=${payload.partnerCode}` +
            `&payType=${payload.payType}` +
            `&requestId=${payload.requestId}` +
            `&responseTime=${payload.responseTime}` +
            `&resultCode=${payload.resultCode}` +
            `&transId=${payload.transId}`;

        const computed = this.hmac(rawString, secretKey);

        // Constant-time compare để tránh timing attack
        try {
            return crypto.timingSafeEqual(
                Buffer.from(signature.toLowerCase(), 'utf-8'),
                Buffer.from(computed.toLowerCase(), 'utf-8'),
            );
        } catch {
            return false;
        }
    }

    // Ký request refund.
    // Raw string format:
    //   accessKey={accessKey}&amount={amount}&description={description}&orderId={orderId}
    //   &partnerCode={partnerCode}&requestId={requestId}&transId={transId}
    signRefund(
        payload: {
            accessKey: string;
            amount: string | number;
            description: string;
            orderId: string;
            partnerCode: string;
            requestId: string;
            transId: string | number;
        },
        secretKey: string,
    ): string {
        const rawString =
            `accessKey=${payload.accessKey}` +
            `&amount=${payload.amount}` +
            `&description=${payload.description}` +
            `&orderId=${payload.orderId}` +
            `&partnerCode=${payload.partnerCode}` +
            `&requestId=${payload.requestId}` +
            `&transId=${payload.transId}`;

        return this.hmac(rawString, secretKey);
    }

    // Ký request query transaction status.
    // Raw string format:
    //   accessKey={accessKey}&orderId={orderId}&partnerCode={partnerCode}&requestId={requestId}
    signQuery(
        payload: {
            accessKey: string;
            orderId: string;
            partnerCode: string;
            requestId: string;
        },
        secretKey: string,
    ): string {
        const rawString =
            `accessKey=${payload.accessKey}` +
            `&orderId=${payload.orderId}` +
            `&partnerCode=${payload.partnerCode}` +
            `&requestId=${payload.requestId}`;

        return this.hmac(rawString, secretKey);
    }

    // Tính HMAC-SHA256, output hex lowercase
    private hmac(rawString: string, secretKey: string): string {
        return crypto.createHmac('sha256', secretKey).update(rawString, 'utf-8').digest('hex');
    }
}
