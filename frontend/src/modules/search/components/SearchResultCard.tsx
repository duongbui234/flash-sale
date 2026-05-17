import Link from 'next/link';
import type { SearchResultItem } from '../types/search.types';

interface Props {
    item: SearchResultItem;
}

/**
 * Product card cho search results. `nameHighlight` chứa <mark>...</mark> markup
 * từ BE — render via dangerouslySetInnerHTML; BE chỉ emit literal `<mark>` quanh
 * query terms (no scripts), an toàn.
 *
 * Phase 11.5: thumbnailUrl / slug / soldCount giờ là dữ liệu thật từ ProductView
 * denormalized (không còn placeholder). Fallback vẫn giữ cho safety:
 *   - thumbnailUrl='' → placeholder 📦 (legacy rows chưa rebuild ProductImage)
 *   - slug fallback UUID (BE đã accept cả /products/{uuid} và /products/{slug})
 *   - soldCount=0 → ẩn dòng "Đã bán"
 *
 * Dùng <img> thay <Image>: search list có thể lên tới 24 items mỗi page, Next/
 * Image preload + LCP optimization overhead không xứng đáng cho aspect-square
 * 200px. picsum.photos đã whitelist trong next.config nếu cần migrate sau.
 */
export function SearchResultCard({ item }: Props) {
    const nameHTML = item.nameHighlight ?? item.name;
    return (
        <Link
            href={`/products/${item.slug}`}
            className="group flex flex-col overflow-hidden rounded-md border border-gray-200 bg-white transition-shadow hover:shadow-md"
        >
            <div className="relative aspect-square bg-gradient-to-br from-gray-100 to-gray-200">
                {item.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        src={item.thumbnailUrl}
                        alt={item.name}
                        className="absolute inset-0 h-full w-full object-cover"
                    />
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-4xl">
                        📦
                    </div>
                )}
                {item.isFlashSale && (
                    <span className="absolute left-2 top-2 rounded bg-red-500 px-2 py-0.5 text-xs font-semibold text-white">
                        🔥 Flash Sale
                    </span>
                )}
            </div>
            <div className="flex flex-col gap-1 p-2">
                <p
                    className="line-clamp-2 min-h-[2.5rem] text-sm text-gray-800 [&_mark]:bg-yellow-200 [&_mark]:px-0.5 [&_mark]:text-inherit"
                    dangerouslySetInnerHTML={{ __html: nameHTML }}
                />
                <div className="flex items-baseline gap-1">
                    <span className="text-base font-semibold text-orange-600">
                        {item.minPrice.toLocaleString('vi-VN')}đ
                    </span>
                    {item.maxPrice > item.minPrice && (
                        <span className="text-xs text-gray-500">
                            — {item.maxPrice.toLocaleString('vi-VN')}đ
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2 text-xs text-gray-500">
                    {item.avgRating > 0 && (
                        <span className="flex items-center gap-0.5">
                            <span className="text-yellow-400">★</span>
                            {item.avgRating.toFixed(1)}
                            <span className="text-gray-400">({item.reviewCount})</span>
                        </span>
                    )}
                    {item.soldCount > 0 && <span>Đã bán {item.soldCount}</span>}
                </div>
            </div>
        </Link>
    );
}
