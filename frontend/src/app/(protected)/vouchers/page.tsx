'use client';

import { useState } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { useVouchersQuery, useClaimVoucherMutation, VoucherCard } from '@/modules/voucher';
import type { CouponKind } from '@/modules/voucher';

type TabValue = 'all' | CouponKind;

// Voucher Hub: list public voucher + filter theo kind (DISCOUNT/SHIPPING). Claim → wallet.
export default function VoucherHubPage() {
    const [tab, setTab] = useState<TabValue>('all');
    const kind: CouponKind | undefined = tab === 'all' ? undefined : tab;
    const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useVouchersQuery({ kind });
    const claim = useClaimVoucherMutation();

    const items = data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <div className="max-w-[1000px] mx-auto p-4">
            <h1 className="text-2xl font-bold mb-4">Voucher Hub</h1>

            <Tabs value={tab} onValueChange={(v) => setTab(v as TabValue)}>
                <TabsList>
                    <TabsTrigger value="all">Tất cả</TabsTrigger>
                    <TabsTrigger value="DISCOUNT">Giảm giá</TabsTrigger>
                    <TabsTrigger value="SHIPPING">Freeship</TabsTrigger>
                </TabsList>
                <TabsContent value={tab}>
                    {isLoading ? (
                        <p className="text-muted-foreground">Đang tải...</p>
                    ) : items.length === 0 ? (
                        <p className="text-center text-muted-foreground py-12">Chưa có voucher nào</p>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {items.map((v) => (
                                <VoucherCard key={v.id} voucher={v} onClaim={(code) => claim.mutate(code)} />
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
