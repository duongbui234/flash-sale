'use client';
import { useMemo } from 'react';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { useNotificationPreferences, useUpdateNotificationPreferences } from '../hooks/useNotificationPreferences';

const TYPE_GROUPS: Record<string, { label: string; types: string[] }> = {
    order:   { label: 'Đơn hàng',   types: ['ORDER_PLACED', 'ORDER_PAID', 'ORDER_SHIPPED', 'ORDER_DELIVERED', 'ORDER_CANCELLED'] },
    payment: { label: 'Thanh toán', types: ['PAYMENT_FAILED', 'REFUND_REQUESTED', 'REFUND_APPROVED'] },
    seller:  { label: 'Shop',       types: ['SELLER_APPLICATION_APPROVED', 'SELLER_APPLICATION_REJECTED', 'SELLER_NEW_ORDER'] },
    flash:   { label: 'Flash Sale', types: ['FLASH_SALE_REMINDER', 'FLASH_SALE_CHECKOUT_READY'] },
    other:   { label: 'Khác',       types: ['REVIEW_REMINDER'] },
};
const CHANNELS = ['IN_APP', 'SOCKET', 'EMAIL'] as const;
const CHANNEL_LABEL: Record<string, string> = {
    IN_APP: 'Trong ứng dụng',
    SOCKET: 'Pop-up realtime',
    EMAIL:  'Email',
};

export default function NotificationPreferencesPage() {
    const { data: prefs = [] } = useNotificationPreferences();
    const update = useUpdateNotificationPreferences();

    const grid = useMemo(() => {
        const m = new Map<string, { enabled: boolean; isDefault: boolean }>();
        prefs.forEach((p) => m.set(`${p.type}:${p.channel}`, { enabled: p.enabled, isDefault: p.isDefault }));
        return m;
    }, [prefs]);

    const toggle = (type: string, channel: string, checked: boolean) => {
        update.mutate([{ type: type as never, channel: channel as never, enabled: checked }]);
    };

    return (
        <div className="container max-w-3xl py-6 space-y-6">
            <h1 className="text-2xl font-bold">Cài đặt thông báo</h1>
            {Object.entries(TYPE_GROUPS).map(([key, group]) => (
                <section key={key} className="rounded-md border bg-card">
                    <h2 className="px-4 py-3 border-b font-semibold">{group.label}</h2>
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-muted-foreground border-b">
                                <th className="px-4 py-2">Loại</th>
                                {CHANNELS.map((c) => (
                                    <th key={c} className="px-4 py-2">{CHANNEL_LABEL[c]}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {group.types.map((t) => (
                                <tr key={t} className="border-b last:border-b-0">
                                    <td className="px-4 py-3">{t}</td>
                                    {CHANNELS.map((c) => {
                                        const cell = grid.get(`${t}:${c}`);
                                        return (
                                            <td key={c} className="px-4 py-3">
                                                <div className="flex items-center gap-2">
                                                    <Switch
                                                        checked={cell?.enabled ?? true}
                                                        onCheckedChange={(checked) => toggle(t, c, checked)}
                                                    />
                                                    {cell?.isDefault && (
                                                        <Badge variant="outline" className="text-xs">Mặc định</Badge>
                                                    )}
                                                </div>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </section>
            ))}
        </div>
    );
}
