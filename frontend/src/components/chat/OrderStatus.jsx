// Khối hiển thị trạng thái đơn hàng gần đây trong khung trợ lý AI (không lộ PII)
'use client';

import Link from 'next/link';
import { Package, LogIn, RefreshCw, ChevronRight } from 'lucide-react';
import { formatVND, formatDate, getOrderStatus, getPaymentStatus } from '@/lib/format';

// Hiển thị danh sách đơn hàng tóm tắt cho customer hoặc lời mời đăng nhập cho khách
export default function OrderStatus({ user, ordersState, onReload }) {
  if (!ordersState?.visible) return null;

  if (!user) {
    return (
      <div className="mx-3 mb-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/70 p-3 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
          <Package className="w-3.5 h-3.5 text-brand-blue" />
          <span>Tra cứu đơn hàng</span>
        </div>
        <p className="mt-1 text-[11px] text-neutral-600 dark:text-neutral-300">
          Vui lòng đăng nhập tài khoản khách hàng để xem trạng thái các đơn hàng gần đây của bạn.
        </p>
        <Link
          href="/login"
          className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-brand-blue text-white hover:bg-blue-700 transition-colors motion-reduce:transition-none"
        >
          <LogIn className="w-3.5 h-3.5" />
          Đăng nhập ngay
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-3 mb-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/70 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
          <Package className="w-3.5 h-3.5 text-brand-blue" />
          <span>Đơn hàng gần đây</span>
        </div>
        <button
          type="button"
          disabled={ordersState.loading}
          onClick={onReload}
          className="inline-flex items-center gap-1 text-[11px] text-brand-blue hover:underline disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${ordersState.loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          Tải lại
        </button>
      </div>

      {ordersState.loading && (
        <p className="mt-2 text-[11px] text-neutral-500">Đang tải danh sách đơn hàng...</p>
      )}

      {!ordersState.loading && ordersState.error && (
        <p className="mt-2 text-[11px] text-rose-600 dark:text-rose-400">{ordersState.error}</p>
      )}

      {!ordersState.loading && !ordersState.error && ordersState.items.length === 0 && (
        <p className="mt-2 text-[11px] text-neutral-600 dark:text-neutral-300">
          Bạn chưa có đơn hàng nào tại cửa hàng.
        </p>
      )}

      {!ordersState.loading && ordersState.items.length > 0 && (
        <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
          {ordersState.items.map((order) => {
            const statusMeta = getOrderStatus(order.status);
            const paymentMeta = getPaymentStatus(order.paymentStatus);
            const isValidOrderId = /^[0-9a-f]{24}$/i.test(String(order.id || ''));
            const orderHref = isValidOrderId ? `/orders/${encodeURIComponent(order.id)}` : '/orders';
            return (
              <Link
                key={order.id}
                href={orderHref}
                className="block rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 p-2 hover:border-brand-blue transition-colors motion-reduce:transition-none"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-semibold text-[11px] text-neutral-900 dark:text-neutral-100 truncate">
                    #{order.orderCode || order.id.slice(-6)}
                  </span>
                  <span className="text-[11px] font-bold text-brand-blue dark:text-blue-400 shrink-0">
                    {formatVND(order.total)}
                  </span>
                </div>
                <div className="mt-1 flex items-center flex-wrap gap-1">
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full border ${statusMeta.badge}`}>
                    {statusMeta.label}
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full border ${paymentMeta.badge}`}>
                    {paymentMeta.label}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-neutral-500">
                  <span>{formatDate(order.createdAt, true)}</span>
                  <span className="inline-flex items-center text-brand-blue">
                    Chi tiết
                    <ChevronRight className="w-3 h-3" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <div className="mt-2 pt-1.5 border-t border-neutral-200 dark:border-neutral-700 text-right">
        <Link href="/orders" className="text-[11px] font-semibold text-brand-blue hover:underline">
          Xem tất cả đơn hàng
        </Link>
      </div>
    </div>
  );
}
