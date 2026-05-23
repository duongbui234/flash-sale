'use client';
import { useMemo } from 'react';
import { Container } from '@/shared/components/layout';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
    useNotificationPreferences,
    useUpdateNotificationPreferences,
} from '../hooks/useNotificationPreferences';

const TYPE_GROUPS: Record<string, { label: string; types: string[]; descs?: Record<string, string> }> = {
    order: {
        label: 'Đơn hàng',
        types: ['ORDER_PLACED', 'ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_DELIVERED', 'ORDER_CANCELLED'],
        descs: {
            ORDER_PLACED: 'Khi đơn được tạo thành công',
            ORDER_PAID: 'Khi thanh toán hoàn tất',
            ORDER_SHIPPED: 'Khi đơn được vận chuyển',
            ORDER_DELIVERED: 'Khi đơn đã giao tới',
            ORDER_CANCELLED: 'Khi đơn bị huỷ',
        },
    },
    payment: {
        label: 'Thanh toán & Hoàn tiền',
        types: ['PAYMENT_FAILED', 'REFUND_REQUESTED', 'REFUND_APPROVED'],
    },
    seller: {
        label: 'Người bán',
        types: ['SELLER_APPLICATION_APPROVED', 'SELLER_APPLICATION_REJECTED', 'SELLER_NEW_ORDER'],
    },
    flash: {
        label: 'Flash Sale',
        types: ['FLASH_SALE_REMINDER', 'FLASH_SALE_CHECKOUT_READY'],
    },
    other: {
        label: 'Khác',
        types: ['REVIEW_REMINDER'],
    },
};

const CHANNELS = ['IN_APP', 'SOCKET', 'EMAIL'] as const;
const CHANNEL_LABEL: Record<string, string> = {
    IN_APP: 'Trong ứng dụng',
    SOCKET: 'Pop-up realtime',
    EMAIL: 'Email',
};

const TYPE_LABEL: Record<string, string> = {
    ORDER_PLACED: 'Đơn được tạo',
    ORDER_PAID: 'Đã thanh toán',
    ORDER_SHIPPED: 'Đang giao',
    ORDER_DELIVERED: 'Đã giao',
    ORDER_CANCELLED: 'Đã huỷ',
    PAYMENT_FAILED: 'Thanh toán thất bại',
    REFUND_REQUESTED: 'Đã gửi yêu cầu hoàn tiền',
    REFUND_APPROVED: 'Hoàn tiền được duyệt',
    SELLER_APPLICATION_APPROVED: 'Đơn xin bán hàng duyệt',
    SELLER_APPLICATION_REJECTED: 'Đơn xin bán hàng từ chối',
    SELLER_NEW_ORDER: 'Có đơn mới',
    FLASH_SALE_REMINDER: 'Nhắc nhở phiên',
    FLASH_SALE_CHECKOUT_READY: 'Đến lượt thanh toán',
    REVIEW_REMINDER: 'Nhắc đánh giá',
};

export default function NotificationPreferencesPage() {
    const { data: prefs = [] } = useNotificationPreferences();
    const update = useUpdateNotificationPreferences();

    const grid = useMemo(() => {
        const m = new Map<string, { enabled: boolean; isDefault: boolean }>();
        prefs.forEach((p) =>
            m.set(`${p.type}:${p.channel}`, { enabled: p.enabled, isDefault: p.isDefault }),
        );
        return m;
    }, [prefs]);

    const toggle = (type: string, channel: string, checked: boolean) => {
        update.mutate([{ type: type as never, channel: channel as never, enabled: checked }]);
    };

    return (
        <div className="bg-bone">
            <section className="border-b border-haze">
                <Container size="lg" className="py-10 md:py-14">
                    <p className="eyebrow">Cài đặt · Thông báo</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Bạn muốn nghe gì?
                    </h1>
                    <p className="mt-2 max-w-md text-sm text-ash">
                        Bật / tắt từng loại thông báo trên từng kênh. Chúng tôi sẽ tôn trọng lựa chọn của bạn.
                    </p>
                </Container>
            </section>

            <Container size="lg" className="py-10 space-y-8">
                {Object.entries(TYPE_GROUPS).map(([key, group]) => (
                    <section key={key} className="border border-haze bg-card">
                        <header className="border-b border-haze px-6 py-4">
                            <p className="eyebrow">{group.label}</p>
                        </header>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-haze-soft text-left">
                                        <th className="px-6 py-3 eyebrow text-ash font-normal">
                                            Sự kiện
                                        </th>
                                        {CHANNELS.map((c) => (
                                            <th
                                                key={c}
                                                className="px-4 py-3 eyebrow text-ash font-normal text-center"
                                            >
                                                {CHANNEL_LABEL[c]}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {group.types.map((t) => (
                                        <tr
                                            key={t}
                                            className="border-b border-haze-soft last:border-b-0"
                                        >
                                            <td className="px-6 py-4 align-top">
                                                <p className="text-ink text-sm">
                                                    {TYPE_LABEL[t] ?? t}
                                                </p>
                                                {group.descs?.[t] && (
                                                    <p className="text-xs text-ash mt-0.5">
                                                        {group.descs[t]}
                                                    </p>
                                                )}
                                            </td>
                                            {CHANNELS.map((c) => {
                                                const cell = grid.get(`${t}:${c}`);
                                                return (
                                                    <td key={c} className="px-4 py-4 text-center">
                                                        <div className="inline-flex items-center gap-2">
                                                            <Switch
                                                                checked={cell?.enabled ?? true}
                                                                onCheckedChange={(checked) =>
                                                                    toggle(t, c, checked)
                                                                }
                                                            />
                                                            {cell?.isDefault && (
                                                                <Badge
                                                                    variant="outline"
                                                                    className="text-[10px] uppercase tracking-[0.15em]"
                                                                >
                                                                    Mặc định
                                                                </Badge>
                                                            )}
                                                        </div>
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>
                ))}
            </Container>
        </div>
    );
}
