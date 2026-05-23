'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import axios from 'axios';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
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
            <div className="max-w-[600px] mx-auto p-4 space-y-3">
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-48 w-full" />
            </div>
        );
    }

    const selectedItemsCount = cart.shops.flatMap((s) => s.items).filter((i) => i.isSelected).length;

    if (selectedItemsCount === 0) {
        return (
            <div className="max-w-[600px] mx-auto p-4 text-center">
                <p>Bạn chưa chọn sản phẩm nào để thanh toán.</p>
                <Button onClick={() => router.push(ROUTES.CART)} className="mt-3">
                    Quay lại giỏ hàng
                </Button>
            </div>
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
                window.location.href = paymentResult.paymentUrl;
            }
        } catch (err) {
            handleSubmitError(err);
        }
    };

    function handleSubmitError(err: unknown) {
        if (axios.isAxiosError(err)) {
            const status = err.response?.status;
            const code = (err.response?.data as { error?: { code?: string } })?.error?.code;
            const msg = (err.response?.data as { msg?: string })?.msg;

            if (status === 422 || code === 'OUT_OF_STOCK') {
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
        <div className="max-w-[600px] mx-auto p-4 pb-32">
            <h1 className="text-xl font-bold mb-4">Thanh toán</h1>

            {validation && <CartValidationBanner validation={validation} />}

            <FormProvider {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                    <Card>
                        <CardHeader>
                            <CardTitle className="text-base">📍 Địa chỉ giao hàng</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <ShippingAddressForm />
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <CardTitle className="text-base">💳 Phương thức thanh toán</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <PaymentMethodPicker value={paymentMethod} onChange={setPaymentMethod} />
                        </CardContent>
                    </Card>

                    <VoucherSelector selectedCodes={couponCodes} onChange={setCouponCodes} />

                    <OrderPreview cart={cart} />

                    <div className="fixed bottom-0 left-0 right-0 bg-background border-t shadow-lg z-50">
                        <div className="max-w-[600px] mx-auto p-4">
                            <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
                                {isSubmitting ? 'Đang xử lý...' : 'Đặt hàng & Thanh toán'}
                            </Button>
                        </div>
                    </div>
                </form>
            </FormProvider>
        </div>
    );
}
