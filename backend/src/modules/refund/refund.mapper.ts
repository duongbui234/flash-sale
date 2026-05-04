import type { Prisma, RefundRequest } from 'src/generated/prisma/client';
import type { RefundRequestDto } from './dto/refund-request.dto';

export type RefundRequestWithAdminDetail = RefundRequest & {
    order: {
        id: string;
        orderNumber: string;
        status: string;
        deliveredAt: Date | null;
        totalPrice: Prisma.Decimal;
        items: Array<{
            id: string;
            skuId: string;
            skuInfo: Prisma.JsonValue | null;
            productImg: string | null;
            price: Prisma.Decimal;
            quantity: number;
        }>;
    };
    user: { id: string; email: string; name: string | null };
    payment: { id: string; provider: string; amount: Prisma.Decimal; status: string } | null;
};

function getItemName(skuInfo: Prisma.JsonValue | null, skuId: string): string {
    if (skuInfo && typeof skuInfo === 'object' && !Array.isArray(skuInfo) && 'name' in skuInfo) {
        const name = (skuInfo as { name?: unknown }).name;
        if (typeof name === 'string' && name.trim().length > 0) return name;
    }
    return `SKU ${skuId.slice(0, 8)}`;
}

export function toRefundRequestDto(row: RefundRequest): RefundRequestDto {
    return {
        id: row.id,
        orderId: row.orderId,
        userId: row.userId,
        reasonCode: row.reasonCode,
        reasonText: row.reasonText,
        evidenceUrls: row.evidenceUrls,
        status: row.status,
        adminNote: row.adminNote,
        paymentId: row.paymentId,
        refundedAmount: row.refundedAmount?.toString() ?? null,
        providerRefundId: row.providerRefundId,
        createdAt: row.createdAt.toISOString(),
        processedAt: row.processedAt?.toISOString() ?? null,
    };
}

export function toAdminRefundRequestDto(row: RefundRequestWithAdminDetail) {
    return {
        ...toRefundRequestDto(row),
        order: {
            id: row.order.id,
            orderNumber: row.order.orderNumber,
            status: row.order.status,
            deliveredAt: row.order.deliveredAt?.toISOString() ?? null,
            totalPrice: row.order.totalPrice.toString(),
            items: row.order.items.map((item) => ({
                id: item.id,
                name: getItemName(item.skuInfo, item.skuId),
                quantity: item.quantity,
                unitPrice: item.price.toString(),
                thumbnailUrl: item.productImg,
            })),
            payment: row.payment
                ? {
                      id: row.payment.id,
                      provider: row.payment.provider,
                      amount: row.payment.amount.toString(),
                      status: row.payment.status,
                  }
                : null,
        },
        user: row.user,
    };
}
