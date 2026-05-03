'use client';

import { useState } from 'react';
import { ExternalLink, Copy, Check } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { toast } from 'sonner';
import { buildTrackingUrl, PROVIDER_LABEL } from '../types/tracking-providers';
import type { ShippingProvider } from '../types/order.types';

interface Props {
    trackingNumber: string;
    provider: ShippingProvider;
}

export function TrackingDisplay({ trackingNumber, provider }: Props) {
    const [copied, setCopied] = useState(false);
    const url = buildTrackingUrl(provider, trackingNumber);

    const onCopy = async () => {
        await navigator.clipboard.writeText(trackingNumber);
        setCopied(true);
        toast.success('Đã copy mã vận đơn');
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="border rounded-lg p-4 space-y-2">
            <div>
                <p className="text-xs text-muted-foreground">Đơn vị vận chuyển</p>
                <p className="font-medium">{PROVIDER_LABEL[provider]}</p>
            </div>
            <div>
                <p className="text-xs text-muted-foreground">Mã vận đơn</p>
                <p className="font-mono text-sm">{trackingNumber}</p>
            </div>
            <div className="flex gap-2 pt-2">
                <Button size="sm" variant="outline" onClick={onCopy}>
                    {copied ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
                    Copy
                </Button>
                {/* Dùng <a> + buttonVariants vì Button (@base-ui) không hỗ trợ asChild */}
                <a href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'sm' })}>
                    <ExternalLink className="h-3 w-3 mr-1" />
                    Theo dõi
                </a>
            </div>
        </div>
    );
}
