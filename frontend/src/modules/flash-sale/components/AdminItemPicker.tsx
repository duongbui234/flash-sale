'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { addItemSchema, type AddItemFormValues } from '../schemas/create-campaign.schema';
import type { FlashSaleItem, SkuSearchResult } from '../types/flash-sale.types';
import { useSkuSearchQuery } from '../hooks/useCampaignsQuery';

// ============================================================================
// AdminItemPicker — autocomplete SKU search + nhập giá flash + stock allocate.
//
// Flow: type tên product hoặc SKU code → debounced API call → list kết quả →
// chọn → auto-fill skuId UUID + suggest flashSalePrice = price × 0.7 (mặc định
// giảm 30%). Admin có thể override giá tự do.
// ============================================================================

interface AdminItemPickerProps {
    existingItems: FlashSaleItem[];
    onAdd: (input: AddItemFormValues) => Promise<void> | void;
    onRemove: (itemId: string) => Promise<void> | void;
    canEdit: boolean;
}

const triggerClass =
    'inline-flex w-full items-center justify-between rounded-md border border-input bg-background px-3 h-9 text-sm font-normal whitespace-nowrap transition-all hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 outline-none select-none';

function useDebouncedValue<T>(value: T, delayMs: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const t = setTimeout(() => setDebounced(value), delayMs);
        return () => clearTimeout(t);
    }, [value, delayMs]);
    return debounced;
}

export function AdminItemPicker({ existingItems, onAdd, onRemove, canEdit }: AdminItemPickerProps) {
    const [selectedSku, setSelectedSku] = useState<SkuSearchResult | null>(null);
    const [flashSalePrice, setFlashSalePrice] = useState('');
    const [allocatedStock, setAllocatedStock] = useState<number | ''>('');
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const [popoverOpen, setPopoverOpen] = useState(false);
    const [searchInput, setSearchInput] = useState('');
    const debouncedSearch = useDebouncedValue(searchInput, 250);
    const { data: skus, isFetching } = useSkuSearchQuery(debouncedSearch, { enabled: popoverOpen });

    const reset = () => {
        setSelectedSku(null);
        setFlashSalePrice('');
        setAllocatedStock('');
        setError(null);
        setSearchInput('');
    };

    const handleSelectSku = (sku: SkuSearchResult) => {
        setSelectedSku(sku);
        // Auto-suggest flash price = giá hiện tại × 0.7 (giảm 30%) — admin có thể chỉnh.
        const suggested = Math.round(Number(sku.price) * 0.7);
        setFlashSalePrice(String(suggested));
        setPopoverOpen(false);
        setSearchInput('');
    };

    const handleAdd = async () => {
        if (!selectedSku) {
            setError('Vui lòng chọn SKU');
            return;
        }
        const parsed = addItemSchema.safeParse({
            skuId: selectedSku.id,
            flashSalePrice,
            allocatedStock: typeof allocatedStock === 'string' ? Number(allocatedStock) : allocatedStock,
        });
        if (!parsed.success) {
            setError(parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ');
            return;
        }
        setError(null);
        setSubmitting(true);
        try {
            await onAdd(parsed.data);
            reset();
        } finally {
            setSubmitting(false);
        }
    };

    const triggerLabel = useMemo(() => {
        if (!selectedSku) return 'Tìm sản phẩm hoặc SKU code...';
        return `${selectedSku.product.name} — ${selectedSku.sku}`;
    }, [selectedSku]);

    return (
        <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-4">
                <h3 className="mb-3 text-sm font-semibold">Thêm sản phẩm vào campaign</h3>
                <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                        <Label htmlFor="add-sku-trigger">Sản phẩm / SKU</Label>
                        <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
                            <PopoverTrigger
                                id="add-sku-trigger"
                                className={triggerClass}
                                disabled={!canEdit}
                                aria-expanded={popoverOpen}
                            >
                                <span className={cn('truncate', !selectedSku && 'text-muted-foreground')}>
                                    {triggerLabel}
                                </span>
                                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                            </PopoverTrigger>
                            <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                                <Command shouldFilter={false}>
                                    <CommandInput
                                        placeholder="Gõ tên sản phẩm hoặc SKU code..."
                                        value={searchInput}
                                        onValueChange={setSearchInput}
                                    />
                                    <CommandList>
                                        {isFetching && (
                                            <div className="p-3 text-xs text-muted-foreground">Đang tìm...</div>
                                        )}
                                        {!isFetching && (skus ?? []).length === 0 && (
                                            <CommandEmpty>Không có SKU phù hợp.</CommandEmpty>
                                        )}
                                        <CommandGroup>
                                            {(skus ?? []).map((sku) => (
                                                <CommandItem
                                                    key={sku.id}
                                                    value={sku.id}
                                                    onSelect={() => handleSelectSku(sku)}
                                                >
                                                    <Check
                                                        className={cn(
                                                            'mr-2 h-4 w-4',
                                                            selectedSku?.id === sku.id ? 'opacity-100' : 'opacity-0',
                                                        )}
                                                    />
                                                    <div className="flex flex-col">
                                                        <span className="text-sm">{sku.product.name}</span>
                                                        <span className="font-mono text-xs text-muted-foreground">
                                                            {sku.sku} · {Number(sku.price).toLocaleString('vi-VN')}đ
                                                        </span>
                                                    </div>
                                                </CommandItem>
                                            ))}
                                        </CommandGroup>
                                    </CommandList>
                                </Command>
                            </PopoverContent>
                        </Popover>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="add-price">Giá Flash (VND)</Label>
                        <Input
                            id="add-price"
                            value={flashSalePrice}
                            onChange={(e) => setFlashSalePrice(e.target.value)}
                            placeholder={
                                selectedSku
                                    ? `Gốc ${Number(selectedSku.price).toLocaleString('vi-VN')}đ`
                                    : '99000'
                            }
                            disabled={!canEdit || !selectedSku}
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="add-stock">Số lượng</Label>
                        <Input
                            id="add-stock"
                            type="number"
                            min={1}
                            value={allocatedStock}
                            onChange={(e) =>
                                setAllocatedStock(e.target.value === '' ? '' : Number(e.target.value))
                            }
                            placeholder="100"
                            disabled={!canEdit || !selectedSku}
                        />
                    </div>
                </div>
                {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
                <div className="mt-3">
                    <Button onClick={handleAdd} disabled={!canEdit || submitting || !selectedSku} size="sm">
                        {submitting ? 'Đang thêm...' : 'Thêm item'}
                    </Button>
                </div>
            </div>

            {existingItems.length > 0 && (
                <div className="rounded-md border">
                    <table className="w-full text-sm">
                        <thead className="border-b bg-muted/30 text-left text-xs uppercase text-muted-foreground">
                            <tr>
                                <th className="p-2">SKU</th>
                                <th className="p-2">Giá Flash</th>
                                <th className="p-2">Phân bổ</th>
                                <th className="p-2">Đã bán</th>
                                <th className="p-2 text-right">Hành động</th>
                            </tr>
                        </thead>
                        <tbody>
                            {existingItems.map((item) => (
                                <tr key={item.id} className="border-b last:border-b-0">
                                    <td className="p-2 font-mono text-xs">{item.skuId}</td>
                                    <td className="p-2">{Number(item.flashSalePrice).toLocaleString('vi-VN')}đ</td>
                                    <td className="p-2">{item.allocatedStock}</td>
                                    <td className="p-2">{item.soldCount}</td>
                                    <td className="p-2 text-right">
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => onRemove(item.id)}
                                            disabled={!canEdit}
                                            className="text-destructive hover:text-destructive"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
