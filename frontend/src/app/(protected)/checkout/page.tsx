'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import axios from 'axios';
import { ArrowUpRight, MapPin, CreditCard, Ticket } from 'lucide-react';
import { Container } from '@/shared/components/layout';
import { ROUTES } from '@/config/routes';
import { generateIdempotencyKey } from '@/lib/idempotency';
import { useCartQuery, useCartValidationQuery } from '@/modules/cart';
import {
    CheckoutSchema,
    type CheckoutInput,
    useCheckoutMutation,
    ShippingAddressForm,
    PaymentMethodPicker,
    type PaymentMethod,
    OrderPreview,
    CartValidationBanner,
} from '@/modules/checkout';
import { useCreatePaymentMutation } from '@/modules/payment';
import { VoucherSelector } from './_components/VoucherSelector';

interface SectionProps {
    step: number;
    Icon: React.ElementType;
    title: string;
    desc?: string;
    children: React.ReactNode;
}

function Section({ step, Icon, title, desc, children }: SectionProps) {
    return (
        <section className="border border-haze bg-card">
            <header className="flex items-start gap-4 border-b border-haze px-6 py-5">
                <span className="font-mono tabular text-sm text-ash">
                    {step.toString().padStart(2, '0')}
                </span>
                <div className="flex-1">
                    <h2 className="flex items-center gap-2 font-display text-xl text-ink tracking-tight">
                        <Icon className="h-4 w-4 text-ash" strokeWidth={1.5} />
                        {title}
                    </h2>
                    {desc && <p className="mt-1 text-xs text-ash">{desc}</p>}
                </div>
            </header>
            <div className="px-6 py-6">{children}</div>
        </section>
    );
}

export default function CheckoutPage() {
    const router = useRouter();
    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('VNPAY');
    const [couponCodes, setCouponCodes] = useState<string[]>([]);

    const { data: cart, isLoading: cartLoading } = useCartQuery();
    const { data: validation } = useCartValidationQuery(true);
    const checkout = useCheckoutMutation();
    const createPayment = useCreatePaymentMutation();
    const isSubmitting = checkout.isPending || createPayment.isPending;

    const form = useForm<CheckoutInput>({
        resolver: zodResolver(CheckoutSchema),
        defaultValues: {
            shippingAddress: {
                recipientName: '',
                recipientPhone: '',
                provinceCode: '',
                wardCode: '',
                addressLine: '',
                note: '',
            },
            couponCode: '',
            couponCodes: [],
        },
    });

    if (cartLoading || !cart) {
        return (
            <Container size="xl" className="grid gap-10 py-14 lg:grid-cols-[1fr_380px]">
                <div className="space-y-4">
                    <div className="h-40 animate-pulse bg-haze-soft" />
                    <div className="h-40 animate-pulse bg-haze-soft" />
                </div>
                <div className="h-80 animate-pulse bg-haze-soft" />
            </Container>
        );
    }

    const selectedItemsCount = cart.shops.flatMap((s) => s.items).filter((i) => i.isSelected).length;

    if (selectedItemsCount === 0) {
        return (
            <Container size="md" className="py-20 md:py-32 text-center">
                <p className="eyebrow">Thanh toán</p>
                <h1 className="mt-3 font-display text-4xl md:text-5xl text-ink tracking-tight">
                    Chưa có sản phẩm nào được chọn.
                </h1>
                <p className="mt-3 max-w-md mx-auto text-base text-ash">
                    Vui lòng quay lại giỏ hàng và chọn sản phẩm bạn muốn mua.
                </p>
                <button
                    onClick={() => router.push(ROUTES.CART)}
                    className="mt-8 inline-flex items-center gap-2 bg-ink px-7 py-3.5 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors"
                >
                    Về giỏ hàng
                </button>
            </Container>
        );
    }

    const onSubmit = async (data: CheckoutInput) => {
        if (validation && !validation.ok && validation.blocking.length > 0) {
            toast.error('Cần xử lý các vấn đề trong giỏ hàng trước khi thanh toán');
            return;
        }

        try {
            const checkoutKey = generateIdempotencyKey();
            const checkoutResult = await checkout.mutateAsync({
                input: { ...data, couponCodes },
                idempotencyKey: checkoutKey,
            });

            const paymentKey = generateIdempotencyKey();
            const paymentResult = await createPayment.mutateAsync({
                input: {
                    groupId: checkoutResult.groupId,
                    provider: paymentMethod,
                    returnUrl: `${window.location.origin}${ROUTES.PAYMENT.RESULT}`,
                },
                idempotencyKey: paymentKey,
            });

            if (paymentMethod === 'MOCK') {
                router.push(ROUTES.PAYMENT.MOCK_PENDING(paymentResult.paymentId));
            } else {
                window.location.assign(paymentResult.paymentUrl);
            }
        } catch (err) {
            handleSubmitError(err);
        }
    };

    function handleSubmitError(err: unknown) {
        if (axios.isAxiosError(err)) {
            const status = err.response?.status;
            // Body lỗi của BE: { msg, message, code, details, correlationId }
            const data = err.response?.data as { code?: string; msg?: string } | undefined;
            const code = data?.code;
            const msg = data?.msg;

            // 422 CART_VALIDATION_FAILED: SKU/shop ngừng bán; 409 OUT_OF_STOCK_AT_RESERVE: hết hàng lúc giữ kho
            if (status === 422 || code === 'OUT_OF_STOCK_AT_RESERVE') {
                toast.error(msg || 'Có sản phẩm hết hàng. Vui lòng kiểm tra giỏ hàng.', {
                    action: {
                        label: 'Xem giỏ hàng',
                        onClick: () => router.push(ROUTES.CART),
                    },
                });
                return;
            }
            if (status === 503) {
                toast.error('Cổng thanh toán đang gặp sự cố. Vui lòng thử lại.');
                return;
            }
            toast.error(msg || 'Có lỗi khi đặt hàng');
            return;
        }
        toast.error('Có lỗi không xác định');
    }

    return (
        <div className="bg-bone pb-32 md:pb-20">
            <section className="border-b border-haze">
                <Container size="xl" className="py-10 md:py-14">
                    <p className="eyebrow">Bước cuối</p>
                    <h1 className="mt-2 font-display text-4xl md:text-5xl text-ink tracking-tight">
                        Hoàn tất đơn hàng
                    </h1>
                    <p className="mt-2 text-sm text-ash">
                        Kiểm tra địa chỉ, chọn cách thanh toán, áp voucher rồi xác nhận.
                    </p>
                </Container>
            </section>

            <Container size="xl" className="grid gap-10 py-10 lg:grid-cols-[1fr_400px] lg:gap-12">
                <FormProvider {...form}>
                    <form
                        id="checkout-form"
                        onSubmit={form.handleSubmit(onSubmit)}
                        className="space-y-5 min-w-0"
                    >
                        {validation && <CartValidationBanner validation={validation} />}

                        <Section
                            step={1}
                            Icon={MapPin}
                            title="Địa chỉ giao hàng"
                            desc="Người nhận và nơi giao."
                        >
                            <ShippingAddressForm />
                        </Section>

                        <Section
                            step={2}
                            Icon={CreditCard}
                            title="Phương thức thanh toán"
                        >
                            <PaymentMethodPicker
                                value={paymentMethod}
                                onChange={setPaymentMethod}
                            />
                        </Section>

                        <Section
                            step={3}
                            Icon={Ticket}
                            title="Mã giảm giá"
                            desc="Áp mã từ ví voucher của bạn (tuỳ chọn)."
                        >
                            <VoucherSelector
                                selectedCodes={couponCodes}
                                onChange={setCouponCodes}
                            />
                        </Section>
                    </form>
                </FormProvider>

                <div className="lg:sticky lg:top-28 lg:self-start space-y-5">
                    <OrderPreview cart={cart} />

                    <button
                        type="submit"
                        form="checkout-form"
                        disabled={isSubmitting}
                        className="hidden lg:inline-flex w-full items-center justify-center gap-2 bg-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone hover:bg-rust transition-colors disabled:opacity-40"
                    >
                        {isSubmitting ? 'Đang xử lý…' : 'Xác nhận và thanh toán'}
                        <ArrowUpRight className="h-4 w-4" />
                    </button>

                    <p className="hidden lg:block text-[11px] text-ash leading-relaxed">
                        Bằng việc xác nhận, bạn đồng ý với điều khoản dịch vụ và chính
                        sách bảo mật của Lửa.
                    </p>
                </div>
            </Container>

            {/* Mobile sticky submit */}
            <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-haze bg-bone/95 backdrop-blur px-4 py-3">
                <button
                    type="submit"
                    form="checkout-form"
                    disabled={isSubmitting}
                    className="w-full inline-flex items-center justify-center gap-2 bg-ink py-4 text-[12px] font-medium tracking-[0.15em] uppercase text-bone disabled:opacity-40"
                >
                    {isSubmitting ? 'Đang xử lý…' : 'Xác nhận và thanh toán'}
                </button>
            </div>
        </div>
    );
}
