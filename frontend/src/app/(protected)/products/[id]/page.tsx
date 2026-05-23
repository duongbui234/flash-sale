'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Minus, Plus, ShoppingBag, Zap, Heart, Share2, Truck, ShieldCheck, RotateCcw } from 'lucide-react';
import { useProductDetailQuery, VariantSelector } from '@/modules/product';
import type { ProductSku } from '@/modules/product';
import { useAddCartItemMutation } from '@/modules/cart';
import { RatingSummary, ReviewList } from '@/modules/review';
import { Container } from '@/shared/components/layout';
import { Badge } from '@/components/ui/badge';
import { ROUTES } from '@/config/routes';
import { formatPrice, getPriceRange } from '@/shared/lib/utils/formatters';
import { cn } from '@/lib/utils';

function hueFromId(id: string): number {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
    return (h % 80) + 18;
}

export default function ProductDetailPage() {
    const params = useParams();
    const router = useRouter();
    const id = params.id as string;

    const { data: product, isPending, error } = useProductDetailQuery(id);

    const [selectedSku, setSelectedSku] = useState<ProductSku | null>(null);
    const [quantity, setQuantity] = useState(1);
    const [activeImageIdx, setActiveImageIdx] = useState(0);

    const addToCart = useAddCartItemMutation();

    useEffect(() => {
        if (product && product.attributes.length === 0) {
            const activeSku = product.skus.find((s: ProductSku) => s.status === 1);
            if (activeSku) setSelectedSku(activeSku);
        }
    }, [product]);

    if (isPending) {
        return (
            <Container size="xl" className="grid gap-12 py-12 md:grid-cols-2 md:py-20">
                <div className="aspect-square animate-pulse bg-haze-soft" />
                <div className="space-y-4">
                    <div className="h-4 w-1/3 animate-pulse bg-haze-soft" />
                    <div className="h-10 w-3/4 animate-pulse bg-haze-soft" />
                    <div className="h-8 w-1/2 animate-pulse bg-haze-soft" />
                    <div className="h-32 animate-pulse bg-haze-soft" />
                    <div className="h-12 animate-pulse bg-haze-soft" />
                </div>
            </Container>
        );
    }

    if (error || !product) {
        return (
            <Container size="md" className="py-20 text-center">
                <p className="font-display text-3xl text-ink mb-2">Không thể tải sản phẩm</p>
                <p className="text-sm text-ash mb-6">Sản phẩm không tồn tại hoặc đã bị gỡ.</p>
                <Link
                    href="/products"
                    className="inline-flex items-center gap-2 border border-ink px-6 py-3 text-[12px] font-medium tracking-[0.15em] uppercase hover:bg-ink hover:text-bone transition-colors"
                >
                    Về cửa hàng
                </Link>
            </Container>
        );
    }

    const displayPrice = selectedSku
        ? formatPrice(selectedSku.price)
        : getPriceRange(product.skus.filter((s) => s.status === 1));
    const originalPrice = selectedSku?.originalPrice;
    const discountPct =
        originalPrice && selectedSku && originalPrice > selectedSku.price
            ? Math.round(((originalPrice - selectedSku.price) / originalPrice) * 100)
            : 0;

    const totalInventoryCount = product.skus
        .filter((s) => s.status === 1)
        .reduce((sum, s) => sum + (s.inventory?.totalStock ?? 0), 0);
    const displayStock = selectedSku ? selectedSku.inventory?.totalStock ?? 0 : totalInventoryCount;

    const isFlashSku = selectedSku?.inventory?.isFlashSale;

    const canBuy = !!selectedSku || product.attributes.length === 0;
    const isAdding = addToCart.isPending;
    const hue = hueFromId(product.id);

    const decrementQty = () => setQuantity((q) => Math.max(1, q - 1));
    const incrementQty = () => setQuantity((q) => Math.min(displayStock || 1, q + 1));

    const handleAddToCart = async () => {
        const sku = selectedSku ?? product.skus.find((s) => s.status === 1);
        if (!sku) return;
        await addToCart.mutateAsync({ skuId: sku.id, quantity });
    };

    const handleBuyNow = async () => {
        try {
            await handleAddToCart();
            router.push(ROUTES.CART);
        } catch {
            /* toast handled inside mutation */
        }
    };

    const initial = product.name?.[0]?.toUpperCase() ?? '·';
    const thumbs = Array.from({ length: 4 });

    return (
        <div className="bg-bone pb-32 md:pb-20">
            <Container size="xl" className="py-8 md:py-14">
                {/* Breadcrumb */}
                <nav className="text-xs text-ash mb-8">
                    <Link href="/" className="hover:text-ink">Trang chủ</Link>
                    <span className="mx-2 text-ash/60">/</span>
                    <Link href="/products" className="hover:text-ink">Cửa hàng</Link>
                    <span className="mx-2 text-ash/60">/</span>
                    <span className="text-ink">{product.name}</span>
                </nav>

                <div className="grid gap-12 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
                    {/* Gallery — sticky on desktop */}
                    <div className="lg:sticky lg:top-28 lg:self-start">
                        <div
                            className="relative aspect-square w-full overflow-hidden border border-haze"
                            style={{ backgroundColor: `oklch(0.94 0.04 ${hue})` }}
                        >
                            <div className="grain absolute inset-0 opacity-40" />
                            <span
                                aria-hidden="true"
                                className="absolute inset-0 flex items-center justify-center font-display text-[20rem] leading-none text-ink/10"
                                style={{ fontWeight: 300, letterSpacing: '-0.05em' }}
                            >
                                {initial}
                            </span>
                            {isFlashSku && (
                                <Badge
                                    variant="ember"
                                    className="absolute left-4 top-4 rounded-sm px-3 py-1 text-[11px] tracking-[0.18em] uppercase font-medium"
                                >
                                    Flash · Lửa
                                </Badge>
                            )}
                            <div className="absolute right-4 top-4 flex flex-col gap-2">
                                <button
                                    type="button"
                                    aria-label="Thêm vào yêu thích"
                                    className="inline-flex h-10 w-10 items-center justify-center border border-haze bg-card text-ink hover:bg-ink hover:text-bone transition-colors"
                                >
                                    <Heart className="h-4 w-4" />
                                </button>
                                <button
                                    type="button"
                                    aria-label="Chia sẻ"
                                    className="inline-flex h-10 w-10 items-center justify-center border border-haze bg-card text-ink hover:bg-ink hover:text-bone transition-colors"
                                >
                                    <Share2 className="h-4 w-4" />
                                </button>
                            </div>
                        </div>
                        <div className="mt-4 grid grid-cols-4 gap-2">
                            {thumbs.map((_, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    onClick={() => setActiveImageIdx(i)}
                                    className={cn(
                                        'aspect-square border transition-colors relative overflow-hidden',
                                        activeImageIdx === i
                                            ? 'border-ink'
                                            : 'border-haze hover:border-ink/50',
                                    )}
                                    style={{ backgroundColor: `oklch(0.93 0.04 ${(hue + i * 18) % 100 + 18})` }}
                                    aria-label={`Ảnh ${i + 1}`}
                                >
                                    <span
                                        aria-hidden="true"
                                        className="absolute inset-0 flex items-center justify-center font-display text-3xl text-ink/20"
                                    >
                                        {initial}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Info column */}
                    <div className="space-y-8">
                        <div>
                            {product.shopName && (
                                <p className="eyebrow mb-3">{product.shopName}</p>
                            )}
                            <h1 className="font-display text-3xl md:text-4xl lg:text-5xl tracking-[-0.015em] text-ink leading-[1.05]">
                                {product.name}
                            </h1>

                            {product.avgRating != null && product.reviewCount != null && product.reviewCount > 0 && (
                                <div className="mt-4 flex items-center gap-3 text-sm text-ash">
                                    <span className="inline-flex items-center gap-1">
                                        <span className="text-amber-glow">★</span>
                                        <span className="text-ink tabular">
                                            {Number(product.avgRating).toFixed(1)}
                                        </span>
                                    </span>
                                    <span className="text-haze">·</span>
                                    <span>{product.reviewCount.toLocaleString('vi-VN')} đánh giá</span>
                                </div>
                            )}
                        </div>

                        {/* Price block */}
                        <div className="border-y border-haze py-6">
                            <div className="flex items-baseline gap-4 flex-wrap">
                                <span
                                    className={cn(
                                        'font-display tabular text-4xl md:text-5xl tracking-tight leading-none',
                                        isFlashSku ? 'text-ember' : 'text-ink',
                                    )}
                                >
                                    {displayPrice}
                                </span>
                                {originalPrice && selectedSku && originalPrice > selectedSku.price && (
                                    <span className="text-lg text-ash line-through tabular">
                                        {formatPrice(originalPrice)}
                                    </span>
                                )}
                                {discountPct > 0 && (
                                    <Badge variant="emberSoft" className="rounded-sm px-2 py-1 text-xs tabular">
                                        -{discountPct}%
                                    </Badge>
                                )}
                            </div>
                            <p className="mt-2 text-xs text-ash">
                                Giá đã bao gồm VAT. Phí vận chuyển tính ở bước thanh toán.
                            </p>
                        </div>

                        <VariantSelector
                            attributes={product.attributes}
                            skus={product.skus}
                            onSkuChange={setSelectedSku}
                        />

                        {/* Quantity */}
                        <div className="space-y-3">
                            <div className="flex items-baseline justify-between">
                                <span className="eyebrow">Số lượng</span>
                                <span className="text-xs text-ash tabular">
                                    Còn {displayStock} món
                                </span>
                            </div>
                            <div className="flex items-center gap-4">
                                <div className="inline-flex items-stretch border border-haze">
                                    <button
                                        type="button"
                                        onClick={decrementQty}
                                        disabled={quantity <= 1}
                                        className="inline-flex h-11 w-11 items-center justify-center text-ink hover:bg-haze-soft disabled:opacity-30"
                                        aria-label="Giảm số lượng"
                                    >
                                        <Minus className="h-4 w-4" />
                                    </button>
                                    <input
                                        type="number"
                                        className="h-11 w-14 border-x border-haze bg-transparent text-center text-base text-ink tabular outline-none"
                                        value={quantity}
                                        min={1}
                                        max={displayStock}
                                        onChange={(e) => {
                                            const next = Number(e.target.value);
                                            if (Number.isNaN(next) || next < 1) return;
                                            setQuantity(Math.min(displayStock || 1, next));
                                        }}
                                    />
                                    <button
                                        type="button"
                                        onClick={incrementQty}
                                        disabled={quantity >= displayStock}
                                        className="inline-flex h-11 w-11 items-center justify-center text-ink hover:bg-haze-soft disabled:opacity-30"
                                        aria-label="Tăng số lượng"
                                    >
                                        <Plus className="h-4 w-4" />
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* CTA — desktop inline */}
                        <div className="hidden md:flex gap-3">
                            <button
                                type="button"
                                onClick={handleAddToCart}
                                disabled={!canBuy || isAdding || displayStock < 1}
                                className="flex-1 inline-flex items-center justify-center gap-2 border border-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-ink hover:bg-ink hover:text-bone transition-colors disabled:opacity-40"
                            >
                                <ShoppingBag className="h-4 w-4" />
                                {isAdding ? 'Đang thêm…' : 'Vào giỏ hàng'}
                            </button>
                            <button
                                type="button"
                                onClick={handleBuyNow}
                                disabled={!canBuy || isAdding || displayStock < 1}
                                className="flex-1 inline-flex items-center justify-center gap-2 bg-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                            >
                                <Zap className="h-4 w-4" />
                                {isAdding ? 'Đang xử lý…' : 'Mua ngay'}
                            </button>
                        </div>

                        {!selectedSku && product.attributes.length > 0 && (
                            <p className="text-xs text-rust italic">
                                Vui lòng chọn phân loại trước khi mua
                            </p>
                        )}

                        {/* Trust strip */}
                        <ul className="grid grid-cols-3 gap-2 border-t border-haze pt-6">
                            {[
                                { Icon: Truck, label: 'Giao 24-48h', sub: 'TP.HCM & HN' },
                                { Icon: RotateCcw, label: 'Đổi trả 7 ngày', sub: 'Không hỏi lý do' },
                                { Icon: ShieldCheck, label: 'Chính hãng', sub: 'Đảm bảo từ seller' },
                            ].map(({ Icon, label, sub }) => (
                                <li key={label} className="flex items-start gap-2.5">
                                    <Icon className="h-4 w-4 mt-0.5 text-ash shrink-0" strokeWidth={1.5} />
                                    <div>
                                        <p className="text-xs font-medium text-ink leading-tight">
                                            {label}
                                        </p>
                                        <p className="text-[10px] text-ash leading-tight mt-0.5">
                                            {sub}
                                        </p>
                                    </div>
                                </li>
                            ))}
                        </ul>

                        {/* Description */}
                        <section className="border-t border-haze pt-8 space-y-4">
                            <h2 className="eyebrow">Mô tả sản phẩm</h2>
                            <div className="text-[15px] leading-[1.7] text-ink/85 whitespace-pre-wrap">
                                {product.description || 'Đang cập nhật mô tả từ người bán…'}
                            </div>
                        </section>
                    </div>
                </div>

                {/* Reviews */}
                <section className="mt-20 pt-12 border-t border-haze space-y-8">
                    <div>
                        <p className="eyebrow">Đánh giá</p>
                        <h2 className="mt-2 font-display text-3xl md:text-4xl text-ink tracking-tight">
                            Khách hàng nói gì.
                        </h2>
                    </div>
                    {product.avgRating !== undefined && (
                        <RatingSummary
                            rating={{
                                avgRating:
                                    product.avgRating != null
                                        ? Number(product.avgRating)
                                        : null,
                                reviewCount: product.reviewCount ?? 0,
                                starDistribution:
                                    product.starDistribution ?? {
                                        '1': 0,
                                        '2': 0,
                                        '3': 0,
                                        '4': 0,
                                        '5': 0,
                                    },
                            }}
                        />
                    )}
                    <ReviewList productId={product.id} />
                </section>
            </Container>

            {/* Sticky mobile CTA */}
            <div className="fixed inset-x-0 bottom-0 z-30 md:hidden border-t border-haze bg-bone/95 backdrop-blur supports-[backdrop-filter]:bg-bone/80">
                <div className="flex items-stretch gap-2 px-4 py-3">
                    <button
                        type="button"
                        onClick={handleAddToCart}
                        disabled={!canBuy || isAdding || displayStock < 1}
                        className="flex-1 inline-flex items-center justify-center gap-2 border border-ink py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-ink disabled:opacity-40"
                    >
                        <ShoppingBag className="h-4 w-4" />
                        Vào giỏ
                    </button>
                    <button
                        type="button"
                        onClick={handleBuyNow}
                        disabled={!canBuy || isAdding || displayStock < 1}
                        className="flex-1 inline-flex items-center justify-center gap-2 bg-ink py-3 text-[12px] font-medium tracking-[0.15em] uppercase text-bone disabled:opacity-40"
                    >
                        <Zap className="h-4 w-4" />
                        Mua ngay
                    </button>
                </div>
            </div>
        </div>
    );
}
