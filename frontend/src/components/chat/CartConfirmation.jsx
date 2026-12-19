// Khung xem trước và xác nhận thêm sản phẩm vào giỏ hàng kèm đếm ngược 2 phút
'use client';

import { ShoppingBag, AlertTriangle, Clock, X } from 'lucide-react';
import { formatVND } from '@/lib/format';

// Định dạng số giây còn lại thành chuỗi mm:ss
function formatCountdown(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

// Hiển thị xác nhận thêm vào giỏ với kiểm tra giá/tồn kho trước khi gửi
export default function CartConfirmation({
  preview,
  remainingSec,
  submitting,
  error,
  onConfirm,
  onCancel,
}) {
  if (!preview) return null;

  const subtotal = (Number(preview.price) || 0) * (Number(preview.quantity) || 1);

  return (
    <div className="mx-3 mb-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
          <ShoppingBag className="w-3.5 h-3.5 text-brand-blue shrink-0" />
          <span>Xác nhận thêm vào giỏ</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-neutral-600 dark:text-neutral-300">
            <Clock className="w-3 h-3" />
            {formatCountdown(remainingSec)}
          </span>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Đóng xác nhận thêm vào giỏ"
            className="p-0.5 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 text-neutral-500 disabled:opacity-50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-2 space-y-1 text-[11px] text-neutral-700 dark:text-neutral-200">
        <p className="font-semibold text-neutral-900 dark:text-white line-clamp-2">{preview.name}</p>
        <div className="flex items-center justify-between gap-2">
          <span>Đơn giá:</span>
          <span className="font-semibold text-brand-blue dark:text-blue-400">
            {preview.priceChanged && preview.oldPrice !== null && (
              <span className="line-through text-neutral-400 mr-1.5 font-normal">
                {formatVND(preview.oldPrice)}
              </span>
            )}
            {formatVND(preview.price)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Số lượng:</span>
          <span className="font-semibold">{preview.quantity}</span>
        </div>
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-blue-200/70 dark:border-blue-800/70">
          <span className="font-medium">Tạm tính:</span>
          <span className="font-bold text-neutral-900 dark:text-white">{formatVND(subtotal)}</span>
        </div>
      </div>

      {error && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={onConfirm}
          className="flex-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-brand-blue text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
        >
          {submitting ? 'Đang kiểm tra & thêm...' : preview.priceChanged ? 'Xác nhận với giá mới' : 'Xác nhận thêm'}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={onCancel}
          className="px-3 py-1.5 rounded-lg text-[11px] font-medium border border-neutral-300 dark:border-neutral-600 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 transition-colors motion-reduce:transition-none"
        >
          Hủy
        </button>
      </div>
    </div>
  );
}
