'use client';

import { use } from 'react';
import Link from 'next/link';
import { CheckCircle2, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ROUTES } from '@/config/routes';
import { useOrdersByGroup } from '@/modules/order';

interface PageProps {
    params: Promise<{ groupId: string }>;
}

const formatVND = (amount: string | number) =>
    new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(amount));

export default function OrderSuccessPage({ params }: PageProps) {
    const { groupId } = use(params);
    const { data: orders, isLoading } = useOrdersByGroup(groupId);

    return (
        <div className="max-w-[600px] mx-auto p-4">
            <div className="text-center py-8">
                <CheckCircle2 className="h-16 w-16 mx-auto text-green-600 mb-4" />
                <h1 className="text-2xl font-bold mb-2">Đặt hàng thành công!</h1>
                <p className="text-sm text-muted-foreground">
                    Mã đơn hàng: <span className="font-mono">{groupId.slice(0, 8)}...</span>
                </p>
            </div>

            <div className="space-y-3 mb-6">
                <h2 className="font-semibold text-sm">Đơn hàng của bạn ({orders?.length ?? 0})</h2>
                {isLoading ? (
                    <Skeleton className="h-24 w-full" />
                ) : (
                    orders?.map((order) => (
                        <Card key={order.id}>
                            <CardContent className="p-4">
                                <div className="flex items-start justify-between mb-2">
                                    <div>
                                        <div className="text-xs text-muted-foreground">
                                            #{order.orderNumber}
                                        </div>
                                        <div className="flex items-center gap-1 mt-1 text-sm font-medium">
                                            <Store className="h-3 w-3" />
                                            {order.shopName}
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div className="font-semibold text-primary">
                                            {formatVND(order.totalPrice)}
                                        </div>
                                        <div className="text-xs text-muted-foreground mt-1">
                                            {order.status}
                                        </div>
                                    </div>
                                </div>
                            </CardContent>
                        </Card>
                    ))
                )}
            </div>

            <div className="space-y-2">
                <Button className="w-full" size="lg">
                    <Link href={ROUTES.PRODUCTS.LIST}>Tiếp tục mua sắm</Link>
                </Button>
            </div>
        </div>
    );
}
