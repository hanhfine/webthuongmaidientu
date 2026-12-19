// Thẻ gợi ý sản phẩm trong khung trợ lý mua sắm AI (hỗ trợ thẻ lịch sử và sản phẩm không còn khả dụng)
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShoppingBag, Sparkles, ChevronRight, Ban, Loader2 } from 'lucide-react';
import { formatVND } from '@/lib/format';
import { resolveProductImage } from '@/lib/productImage';

// Hiển thị danh sách thẻ sản phẩm gợi ý kèm lý do và nút thêm vào giỏ
export default function ProductSuggestion({
  cards = [],
  isHistory = false,
  intent = 'search',
  onAddToCart,
}) {
  const pathname = usePathname();
  const [navigatingId, setNavigatingId] = useState(null);

  // Xóa trạng thái đang chuyển hướng ngay khi route đã đổi sang trang mới
  useEffect(() => {
    setNavigatingId(null);
  }, [pathname]);

  // Tự giải phóng trạng thái nếu điều hướng bị hủy hoặc quá lâu
  useEffect(() => {
    if (!navigatingId) return undefined;
    const timer = setTimeout(() => setNavigatingId(null), 15000);
    return () => clearTimeout(timer);
  }, [navigatingId]);

  if (!Array.isArray(cards) || cards.length === 0) return null;

  const hideCartButtonForHistoryPreview = isHistory && intent === 'cart_preview';

  // Đánh dấu thẻ đang chuyển trang khi người dùng bấm vào liên kết khác trang hiện tại
  const handleProductLinkClick = (event, cardId, href) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    if (pathname === href) {
      return;
    }
    setNavigatingId(cardId);
  };

  return (
    <div className="mt-2.5 space-y-2.5">
      {cards.map((card) => {
        // Thẻ placeholder khi sản phẩm đã bị ẩn hoặc xóa khỏi danh mục
        if (card.unavailable) {
          return (
            <div
              key={card.productId}
              className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-100/80 dark:bg-neutral-800/60 p-2.5 flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400"
            >
              <Ban className="w-4 h-4 shrink-0 text-neutral-400" />
              <span>Sản phẩm không còn khả dụng</span>
            </div>
          );
        }

        const href = `/products/${encodeURIComponent(card.slug || card.productId)}`;
        const imageSrc = resolveProductImage(card);
        const isOutOfStock = !card.available;
        const isNavigating = navigatingId === card.productId;

        return (
          <div
            key={card.productId}
            aria-busy={isNavigating || undefined}
            className={`rounded-xl border bg-white dark:bg-neutral-900 p-2.5 shadow-xs transition-opacity ${
              isNavigating
                ? 'border-brand-blue/60 opacity-85'
                : 'border-neutral-200 dark:border-neutral-700'
            }`}
          >
            <div className="flex gap-2.5">
              <Link
                href={href}
                prefetch={false}
                onClick={(event) => handleProductLinkClick(event, card.productId, href)}
                className="relative w-16 h-16 shrink-0 rounded-lg overflow-hidden bg-neutral-100 dark:bg-neutral-800 border border-neutral-200/70 dark:border-neutral-700"
              >
                <img
                  src={imageSrc}
                  alt={card.name}
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
                {isNavigating && (
                  <span className="absolute inset-0 bg-white/70 dark:bg-neutral-900/70 flex items-center justify-center">
                    <Loader2 className="w-4 h-4 text-brand-blue animate-spin" />
                  </span>
                )}
              </Link>

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-1.5">
                  <Link
                    href={href}
                    prefetch={false}
                    onClick={(event) => handleProductLinkClick(event, card.productId, href)}
                    className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 hover:text-brand-blue line-clamp-2 leading-snug"
                  >
                    {card.name}
                  </Link>
                  {card.isTopPick && (
                    <span className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-brand-blue border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800">
                      <Sparkles className="w-2.5 h-2.5" />
                      Phù hợp nhất
                    </span>
                  )}
                </div>

                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                  {isHistory && (
                    <span className="text-[10px] text-neutral-500 dark:text-neutral-400">
                      Giá hiện tại:
                    </span>
                  )}
                  <span className="text-xs font-bold text-brand-blue dark:text-blue-400">
                    {formatVND(card.price)}
                  </span>
                  <span
                    className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
                      isOutOfStock
                        ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    }`}
                  >
                    {isOutOfStock ? 'Hết hàng' : 'Còn hàng'}
                  </span>
                </div>
              </div>
            </div>

            {card.reason && (
              <p className="mt-2 text-[11px] text-neutral-600 dark:text-neutral-300 leading-relaxed">
                {card.reason}
              </p>
            )}

            {Array.isArray(card.facts) && card.facts.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {card.facts.slice(0, 4).map((fact) => (
                  <span
                    key={`${card.productId}-${fact.label}`}
                    className="inline-block text-[10px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                  >
                    <span className="font-semibold">{fact.label}:</span> {fact.value}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-2.5 flex items-center gap-2">
              {!hideCartButtonForHistoryPreview && (
                <button
                  type="button"
                  disabled={isOutOfStock}
                  onClick={() => onAddToCart?.(card)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-brand-blue text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  {isOutOfStock ? 'Hết hàng' : 'Thêm vào giỏ'}
                </button>
              )}
              <Link
                href={href}
                prefetch={false}
                onClick={(event) => handleProductLinkClick(event, card.productId, href)}
                className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors motion-reduce:transition-none ${
                  isNavigating
                    ? 'border-blue-200 bg-blue-50 text-brand-blue dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300'
                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {isNavigating ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Đang mở...
                  </>
                ) : (
                  <>
                    Chi tiết
                    <ChevronRight className="w-3.5 h-3.5" />
                  </>
                )}
              </Link>
            </div>
          </div>
        );
      })}
    </div>
  );
}
