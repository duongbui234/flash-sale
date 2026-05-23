'use client';

import Link from 'next/link';
import { ShoppingBag, ArrowUpRight } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { useCartQuery, CartShopCard, CartSummary } from '@/modules/cart';

export default function CartPage() {
    const { data: cart, isLoading, error } = useCartQuery();

    if (isLoading) {
        return (
            <Container size="lg" className="py-14 space-y-3">
                <div className="h-32 animate-pulse bg-haze-soft" />
                <div className="h-32 animate-pulse bg-haze-soft" />
            </Container>
        );
    }

    if (error) {
        return (
            <Container size="md" className="py-20 text-center">
                <p className="font-display text-3xl text-rust mb-2">Không tải được giỏ hàng</p>
                <button
                    onClick={() => window.location.reload()}
                    className="mt-4 inline-flex items-center gap-2 border border-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase hover:bg-ink hover:text-bone transition-colors"
                >
                    Thử lại
                </button>
            </Container>
        );
    }

    const isEmpty = !cart || cart.shops.length === 0;

    if (isEmpty) {
        return (
            <Container size="md" className="py-20 md:py-32 text-center">
                <div className="mx-auto inline-flex h-16 w-16 items-center justify-center border border-haze rounded-full">
                    <ShoppingBag className="h-7 w-7 text-ash" strokeWidth={1.5} />
                </div>
                <p className="eyebrow mt-8">Giỏ hàng</p>
                <h1 className="mt-3 font-display text-4xl md:text-5xl text-ink tracking-tight">
                    Đang trống.
                </h1>
                <p className="mt-3 max-w-md mx-auto text-base text-ash">
                    Bạn chưa thêm sản phẩm nào. Hãy ghé qua kệ hàng — phiên hôm nay
                    có rất nhiều món mới.
                </p>
                <Link
                    href={ROUTES.PRODUCTS.LIST}
                    className="mt-8 inline-flex items-center gap-2 bg-ink px-7 py-3.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                >
                    Khám phá cửa hàng
                    <ArrowUpRight className="h-4 w-4" />
                </Link>
            </Container>
        );
    }

    return (
        <div className="bg-bone pb-32 md:pb-20">
            <section className="border-b border-haze">
                <Container size="xl" className="py-10 md:py-14">
                    <p className="eyebrow">Đơn hàng đang dựng</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Giỏ hàng của bạn
                    </h1>
                    <p className="mt-2 text-sm text-ash">
                        {cart.shops.length} người bán ·{' '}
                        {cart.shops.reduce((s, sh) => s + sh.items.length, 0)} sản phẩm
                    </p>
                </Container>
            </section>

            <Container size="xl" className="grid gap-10 py-10 lg:grid-cols-[1fr_380px] lg:gap-12">
                <div className="space-y-4 min-w-0">
                    {cart.shops.map((shop) => (
                        <CartShopCard key={shop.shopId} shop={shop} />
                    ))}
                </div>
                <div className="lg:sticky lg:top-28 lg:self-start">
                    <CartSummary cart={cart} />
                </div>
            </Container>
        </div>
    );
}
