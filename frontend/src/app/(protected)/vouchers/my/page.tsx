'use client';

import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { useMyVouchersQuery, VoucherCard } from '@/modules/voucher';
import type { WalletStatus } from '@/modules/voucher';

// My Vouchers: ví voucher của user, filter theo trạng thái (usable/used/expired).
export default function MyVouchersPage() {
    const [status, setStatus] = useState<WalletStatus>('usable');
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useMyVouchersQuery(status);

    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="max-w-[1000px] mx-auto p-4">
            <h1 className="text-2xl font-bold mb-4">Voucher của tôi</h1>

            <Tabs value={status} onValueChange={(v) => setStatus(v as WalletStatus)}>
                <TabsList>
                    <TabsTrigger value="usable">Có thể dùng</TabsTrigger>
                    <TabsTrigger value="used">Đã dùng</TabsTrigger>
                    <TabsTrigger value="expired">Hết hạn</TabsTrigger>
                </TabsList>
                <TabsContent value={status}>
                    {isLoading ? (
                        <p className="text-muted-foreground">Đang tải...</p>
                    ) : items.length === 0 ? (
                        <p className="text-center text-muted-foreground py-12">Không có voucher</p>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {items.map((w) => (
                                <VoucherCard
                                    key={w.id}
                                    voucher={w.coupon}
                                    isClaimed
                                    isUsed={status === 'used'}
                                    isExpired={status === 'expired'}
                                />
                            ))}
                        </div>
                    )}
                    {hasNextPage && (
                        <div className="flex justify-center mt-4">
                            <Button
                                variant="outline"
                                onClick={() => fetchNextPage()}
                                disabled={isFetchingNextPage}
                            >
                                {isFetchingNextPage ? 'Đang tải...' : 'Tải thêm'}
                            </Button>
                        </div>
                    )}
                </TabsContent>
            </Tabs>
        </div>
    );
}
