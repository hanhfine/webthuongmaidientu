// Trang thanh toán VietQR chuyên biệt sau khi đặt đơn chuyển khoản ngân hàng
'use client';

import { useState, useEffect, use } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  CheckCircle2,
  ArrowRight,
  ShoppingBag,
  FileText,
  XCircle,
  MapPin,
  Package,
  ShieldCheck,
  Info,
} from 'lucide-react';
import { formatVND, formatDate } from '@/lib/format';
import SepayPaymentBox from '@/components/order/SepayPaymentBox';
import useOrderPaymentStream from '@/hooks/useOrderPaymentStream';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import api from '@/lib/api';

// Khung xương tải trang thanh toán VietQR
function PaymentPageSkeleton() {
  return (
    <div
      className="max-w-4xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8 space-y-6"
      aria-busy="true"
      aria-label="Đang tải thông tin thanh toán VietQR"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-64 rounded-lg bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
          <div className="h-4 w-48 rounded-md bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
        </div>
        <div className="h-9 w-44 rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
      </div>
      <div className="h-96 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
      <div className="h-44 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
    </div>
  );
}

// Trang thanh toán VietQR tập trung theo mã đơn hàng
export default function CheckoutPaymentPage({ params }) {
  const resolvedParams = use(params);
  const orderId = resolvedParams.id;
  const router = useRouter();
  const { user, isAdmin, loading: authLoading } = useAuth();
  const toast = useToast();

  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);

  // Tải chi tiết đơn hàng khi đã xác định trạng thái đăng nhập
  useEffect(() => {
    async function loadOrder() {
      if (authLoading) return;
      if (!user) {
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        const endpoint = isAdmin ? `/api/admin/orders/${orderId}` : `/api/orders/${orderId}`;
        const data = await api.get(endpoint);
        setOrder(data);
      } catch (err) {
        setOrder(null);
        toast.error(err.message || 'Không tìm thấy thông tin đơn hàng');
      } finally {
        setLoading(false);
      }
    }

    loadOrder();
  }, [orderId, user, isAdmin, authLoading, toast]);

  // Chuyển hướng sang trang chi tiết đơn nếu đơn không dùng chuyển khoản ngân hàng
  useEffect(() => {
    if (!order?._id) return;
    if (order.paymentMethod !== 'bank') {
      router.replace(`/orders/${order._id}`);
    }
  }, [order?._id, order?.paymentMethod, router]);

  // Lắng nghe cập nhật thanh toán thời gian thực qua SSE và polling dự phòng
  useOrderPaymentStream({ order, setOrder, user, isAdmin, toast });

  if (authLoading || loading) {
    return <PaymentPageSkeleton />;
  }

  // Yêu cầu đăng nhập nếu khách mở trực tiếp link thanh toán khi chưa đăng nhập
  if (!user) {
    const redirectUrl = encodeURIComponent(`/checkout/payment/${orderId}`);
    return (
      <div className="max-w-3xl w-full min-w-0 mx-auto px-4 sm:px-6 py-20 text-center space-y-3">
        <h1 className="text-xl font-bold text-neutral-900 dark:text-white">
          Vui lòng đăng nhập để tiếp tục thanh toán
        </h1>
        <p className="text-xs text-neutral-500">
          Phiên đăng nhập cần thiết để hiển thị mã VietQR của đơn hàng này.
        </p>
        <div className="pt-2">
          <Link
            href={`/login?redirect=${redirectUrl}`}
            className="inline-block px-7 py-3 rounded-full bg-brand-blue hover:bg-brand-blue-hover text-white text-xs font-bold transition-colors"
          >
            Đăng nhập ngay
          </Link>
        </div>
      </div>
    );
  }

  // Báo lỗi gọn nếu mã đơn không tồn tại hoặc không thuộc quyền xem
  if (!order) {
    return (
      <div className="max-w-3xl w-full min-w-0 mx-auto px-4 sm:px-6 py-20 text-center space-y-3">
        <h1 className="text-xl font-bold text-neutral-900 dark:text-white">
          Không tìm thấy đơn hàng
        </h1>
        <Link
          href={isAdmin ? '/admin/orders' : '/orders'}
          className="inline-block text-sm font-semibold text-brand-blue hover:underline"
        >
          Xem danh sách đơn hàng
        </Link>
      </div>
    );
  }

  // Hiển thị trạng thái chờ ngắn trong lúc redirect đơn COD sang chi tiết đơn
  if (order.paymentMethod !== 'bank') {
    return <PaymentPageSkeleton />;
  }

  const orderShortCode = `#${String(order._id).slice(-8).toUpperCase()}`;
  const paymentStatus = order.paymentStatus || 'pending';
  const isCancelled = order.status === 'cancelled';
  const isPaid = paymentStatus === 'paid';
  const isWaitingPayment = !isCancelled && ['pending', 'partially_paid'].includes(paymentStatus);
  const paidAmount = order.paymentInfo?.paidAmount ?? order.paidAmount ?? order.total ?? 0;
  const overpaidAmount = order.paymentInfo?.overpaidAmount ?? order.overpaidAmount ?? 0;

  // Màn hình xác nhận thanh toán thành công khi hệ thống nhận đủ tiền
  if (isPaid) {
    return (
      <div className="max-w-2xl w-full min-w-0 mx-auto px-4 sm:px-6 py-12">
        <div className="p-7 sm:p-10 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-sm text-center space-y-6">
          <div className="w-16 h-16 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-9 h-9" />
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
              Thanh toán thành công!
            </h1>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 text-pretty">
              Hệ thống đã xác nhận giao dịch chuyển khoản cho đơn hàng{' '}
              <span className="font-mono font-bold text-neutral-900 dark:text-white">
                {order.orderCode || orderShortCode}
              </span>
              . Đơn hàng của bạn đang được chuẩn bị giao.
            </p>
          </div>

          <div className="p-4 sm:p-5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/70 text-xs sm:text-sm space-y-2.5 text-left tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Mã đơn hàng</span>
              <span className="font-mono font-bold text-neutral-900 dark:text-white">
                {orderShortCode}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Số tiền đã thanh toán</span>
              <span className="font-black text-emerald-600 dark:text-emerald-400">
                {formatVND(paidAmount)}
              </span>
            </div>
            {order.payment?.paidAt && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-500">Thời gian xác nhận</span>
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  {formatDate(order.payment.paidAt, true)}
                </span>
              </div>
            )}
          </div>

          {overpaidAmount > 0 && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200 text-xs text-left flex items-start gap-2.5">
              <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed tabular-nums">
                Hệ thống ghi nhận bạn đã chuyển dư <strong>{formatVND(overpaidAmount)}</strong>. Bộ phận CSKH sẽ liên hệ hoàn lại phần tiền thừa cho bạn.
              </p>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link
              href={`/orders/${order._id}`}
              className="w-full sm:w-auto px-7 py-3.5 rounded-2xl bg-brand-blue hover:bg-brand-blue-hover text-white text-xs sm:text-sm font-bold transition-colors flex items-center justify-center gap-2"
            >
              Xem chi tiết đơn hàng
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/products"
              className="w-full sm:w-auto px-7 py-3.5 rounded-2xl border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs sm:text-sm font-bold transition-colors flex items-center justify-center gap-2"
            >
              <ShoppingBag className="w-4 h-4" />
              Tiếp tục mua sắm
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Thanh tiêu đề và bước tiến độ thanh toán */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-neutral-500">
            <span>1. Giỏ hàng</span>
            <span>/</span>
            <span>2. Đặt hàng</span>
            <span>/</span>
            <span className="text-brand-blue font-bold">3. Thanh toán VietQR</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
              Thanh Toán Chuyển Khoản
            </h1>
            <span className="font-mono text-xs sm:text-sm font-bold bg-neutral-100 dark:bg-neutral-800 px-3 py-1 rounded-full text-neutral-700 dark:text-neutral-300">
              {orderShortCode}
            </span>
          </div>
        </div>

        <Link
          href={`/orders/${order._id}`}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-bold text-neutral-700 dark:text-neutral-200 transition-colors"
        >
          <FileText className="w-3.5 h-3.5 text-brand-blue" />
          {isWaitingPayment ? 'Thanh toán sau / Xem chi tiết đơn' : 'Xem chi tiết đơn hàng'}
        </Link>
      </div>

      {/* Thông báo khi đơn đã bị hủy hoặc không còn chờ thanh toán */}
      {isCancelled && (
        <div className="p-5 rounded-3xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-800 dark:text-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <XCircle className="w-6 h-6 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold">Đơn hàng đã bị hủy hoặc hết hạn thanh toán</p>
              <p className="text-xs text-red-700 dark:text-red-300 mt-0.5 text-pretty">
                Vui lòng không chuyển khoản thêm cho đơn hàng này. Bạn có thể xem chi tiết đơn hoặc đặt lại đơn mới.
              </p>
            </div>
          </div>
          <Link
            href="/products"
            className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold text-center shrink-0 transition-colors"
          >
            Mua lại sản phẩm
          </Link>
        </div>
      )}

      {/* Khối QR và hướng dẫn chuyển khoản tập trung dạng 2 cột */}
      <SepayPaymentBox order={order} layout="split" />

      {/* Tóm tắt gọn đơn hàng và địa chỉ nhận hàng để đối chiếu */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        <div className="md:col-span-7 p-5 sm:p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <Package className="w-4 h-4 text-brand-blue" />
              Tóm tắt đơn hàng ({order.items?.length || 0} sản phẩm)
            </h2>
            <span className="text-sm font-black text-brand-blue tabular-nums">
              {formatVND(order.total)}
            </span>
          </div>

          <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
            {order.items?.map((item, idx) => (
              <div key={idx} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-neutral-900 dark:text-white truncate">
                    {item.name}
                  </p>
                  <p className="text-neutral-500 tabular-nums">
                    {formatVND(item.price)} × {item.quantity}
                  </p>
                </div>
                <span className="font-bold text-neutral-900 dark:text-white shrink-0 tabular-nums">
                  {formatVND(item.price * item.quantity)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="md:col-span-5 p-5 sm:p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
          <div className="space-y-1.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-brand-blue" />
              Thông tin nhận hàng
            </h2>
            <p className="text-sm font-bold text-neutral-900 dark:text-white">
              {order.shippingAddress?.fullName}
            </p>
            <p className="text-xs text-neutral-500 tabular-nums">
              {order.shippingAddress?.phone}
            </p>
            <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed text-pretty">
              {order.shippingAddress?.address}
            </p>
          </div>

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-start gap-2 text-[11px] text-neutral-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Bạn có thể đóng trang này bất cứ lúc nào và mở lại mã QR trong mục Đơn hàng của tôi trước khi hết hạn giữ chỗ.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
