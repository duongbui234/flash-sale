'use client';

import { useEffect, useState } from 'react';
import { ProductAttribute, ProductSku } from '../types/product.types';
import { cn } from '@/lib/utils';

interface VariantSelectorProps {
    attributes: ProductAttribute[];
    skus: ProductSku[];
    onSkuChange: (sku: ProductSku | null) => void;
}

export default function VariantSelector({ attributes, skus, onSkuChange }: VariantSelectorProps) {
    const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});

    useEffect(() => {
        if (Object.keys(selectedOptions).length === attributes.length && attributes.length > 0) {
            const matchedSku = skus.find((sku) =>
                Object.entries(selectedOptions).every(
                    ([key, value]) => sku.attributes[key] === value,
                ),
            );
            if (matchedSku && matchedSku.status === 1) onSkuChange(matchedSku);
            else onSkuChange(null);
        } else {
            onSkuChange(null);
        }
    }, [selectedOptions, attributes, skus, onSkuChange]);

    const handleSelectOption = (attributeName: string, value: string) => {
        setSelectedOptions((prev) => ({ ...prev, [attributeName]: value }));
    };

    if (attributes.length === 0) return null;

    return (
        <div className="space-y-6">
            {attributes.map((attr) => (
                <div key={attr.id} className="space-y-3">
                    <div className="flex items-baseline justify-between">
                        <span className="eyebrow">{attr.name}</span>
                        {selectedOptions[attr.name] && (
                            <span className="text-xs text-ink italic">
                                {selectedOptions[attr.name]}
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {attr.values.map((val) => {
                            const isSelected = selectedOptions[attr.name] === val.value;
                            return (
                                <button
                                    key={val.id}
                                    type="button"
                                    onClick={() => handleSelectOption(attr.name, val.value)}
                                    className={cn(
                                        'inline-flex min-w-[52px] items-center justify-center border px-4 py-2.5 text-sm transition-colors',
                                        isSelected
                                            ? 'border-ink bg-ink text-bone'
                                            : 'border-haze bg-card text-ink hover:border-ink',
                                    )}
                                >
                                    {val.value}
                                </button>
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
}
