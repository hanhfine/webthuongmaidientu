// Trang chi tiết đơn hàng theo bố cục 1 cột chuẩn hóa đơn (kiểu Shopee) cân đối và dễ theo dõi
'use client';

import { useState, useEffect, useRef, use } from 'react';
import Link from 'next/link';
import {
  Package,
  Clock,
  MapPin,
  CreditCard,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  XCircle,
  QrCode,
  Copy,
  Check,
  ArrowRight,
  Star,
  X,
} from 'lucide-react';
import {
  formatVND,
  formatDate,
  getOrderStatus,
  getPaymentStatus,
  getPaymentMethodLabel,
} from '@/lib/format';
import SepayPaymentBox, {
  formatPaymentCountdown,
  copyTextValue,
} from '@/components/order/SepayPaymentBox';
import useOrderPaymentStream from '@/hooks/useOrderPaymentStream';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import api from '@/lib/api';

const TIMELINE_STEPS = [
  { key: 'pending', title: 'Đặt hàng', desc: 'Đã tiếp nhận đơn' },
  { key: 'confirmed', title: 'Xác nhận', desc: 'Đang đóng gói' },
  { key: 'shipping', title: 'Đang giao', desc: 'Đơn vị vận chuyển' },
  { key: 'delivered', title: 'Hoàn tất', desc: 'Đã giao thành công' },
];

const RATING_LABELS = {
  1: 'Rất tệ',
  2: 'Không hài lòng',
  3: 'Bình thường',
  4: 'Hài lòng',
  5: 'Tuyệt vời',
};

// Khung xương tải chi tiết đơn hàng khớp bố cục 1 cột hóa đơn
function OrderDetailSkeleton() {
  return (
    <div
      className="max-w-4xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8 space-y-5"
      aria-busy="true"
      aria-label="Đang tải chi tiết đơn hàng"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="h-5 w-36 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
        <div className="h-6 w-48 rounded-full bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
      </div>
      <div className="h-32 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="h-36 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
        <div className="h-36 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
      </div>
      <div className="h-56 rounded-3xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
    </div>
  );
}

// Trang chi tiết đơn hàng cho khách hàng và quản trị viên
export default function OrderDetailPage({ params }) {
  const resolvedParams = use(params);
  const orderId = resolvedParams.id;
  const { user, isAdmin, loading: authLoading } = useAuth();
  const toast = useToast();

  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState(null);
  const copyTimerRef = useRef(null);

  // Trạng thái hộp thoại đánh giá từng sản phẩm khi đơn hàng đã giao thành công
  const [reviewItem, setReviewItem] = useState(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewHover, setReviewHover] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [reviewedProductIds, setReviewedProductIds] = useState({});

  // Tải thông tin chi tiết đơn hàng theo quyền người dùng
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

  // Lắng nghe cập nhật trạng thái thanh toán chuyển khoản theo thời gian thực
  useOrderPaymentStream({ order, setOrder, user, isAdmin, toast });

  const isWaitingBankPayment = Boolean(
    order &&
      order.paymentMethod === 'bank' &&
      order.status !== 'cancelled' &&
      ['pending', 'partially_paid'].includes(order.paymentStatus)
  );

  const expiresAtRaw =
    (order?.paymentStatus === 'partially_paid' && order?.payment?.partialGraceExpiresAt) ||
    order?.paymentInfo?.expiresAt ||
    order?.paymentExpiresAt ||
    order?.payment?.expiresAt ||
    null;
  const expiresAtMs = expiresAtRaw ? new Date(expiresAtRaw).getTime() : null;
  const hasValidExpiry = Boolean(expiresAtMs && Number.isFinite(expiresAtMs));

  // Đếm ngược thời hạn giữ chỗ trên thanh hành động thanh toán
  useEffect(() => {
    if (!isWaitingBankPayment || !hasValidExpiry) {
      setNowMs(null);
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isWaitingBankPayment, hasValidExpiry, expiresAtMs]);

  // Dọn timer nút sao chép mã đơn khi rời trang
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Sao chép mã đơn hàng một chạm
  const handleCopyOrderCode = async () => {
    if (!order?._id) return;
    const codeText = order.orderCode || `#${String(order._id).slice(-8).toUpperCase()}`;
    try {
      await copyTextValue(codeText);
      setCopiedCode(true);
      toast.success('Đã sao chép mã đơn hàng');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedCode(false);
      }, 2000);
    } catch {
      toast.error('Không thể sao chép mã đơn hàng');
    }
  };

  // Gửi yêu cầu hủy đơn hàng và cập nhật giao diện
  const handleCancelOrder = async () => {
    try {
      setCancelling(true);
      const updated = isAdmin
        ? await api.patch(`/api/admin/orders/${order._id}/status`, { status: 'cancelled' })
        : await api.post(`/api/orders/${order._id}/cancel`);
      setOrder(updated);
      setShowCancelModal(false);
      toast.success('Đơn hàng đã được hủy thành công!');
    } catch (err) {
      toast.error(err.message || 'Không thể hủy đơn hàng');
    } finally {
      setCancelling(false);
    }
  };

  // Mở hộp thoại đánh giá cho sản phẩm đã nhận hàng
  const handleOpenReviewModal = (item) => {
    if (!item?.productId) return;
    setReviewItem({
      productId: String(item.productId),
      name: item.name || 'Sản phẩm',
    });
    setReviewRating(5);
    setReviewHover(0);
    setReviewComment('');
    setReviewError('');
  };

  // Đóng hộp thoại đánh giá khi không đang gửi yêu cầu
  const handleCloseReviewModal = () => {
    if (reviewSubmitting) return;
    setReviewItem(null);
    setReviewError('');
  };

  // Gửi đánh giá sản phẩm lên API hiện có POST /api/products/:id/reviews
  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!reviewItem?.productId || reviewSubmitting) return;

    setReviewError('');
    try {
      setReviewSubmitting(true);
      await api.post(`/api/products/${reviewItem.productId}/reviews`, {
        rating: reviewRating,
        comment: reviewComment.trim(),
      });
      setReviewedProductIds((prev) => ({ ...prev, [reviewItem.productId]: true }));
      toast.success('Cảm ơn bạn đã gửi đánh giá sản phẩm!');
      setReviewItem(null);
      setReviewComment('');
    } catch (err) {
      setReviewError(err.message || 'Không thể gửi đánh giá lúc này. Vui lòng thử lại.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  if (authLoading || loading) {
    return <OrderDetailSkeleton />;
  }

  if (!user) {
    return (
      <div className="max-w-4xl w-full min-w-0 mx-auto px-4 sm:px-6 py-20 text-center space-y-2">
        <h2 className="text-xl font-bold">Vui lòng đăng nhập để xem chi tiết đơn hàng</h2>
        <Link
          href={`/login?redirect=${encodeURIComponent(`/orders/${orderId}`)}`}
          className="text-sm font-semibold text-brand-blue hover:underline"
        >
          Đăng nhập ngay
        </Link>
      </div>
    );
  }

  const backHref = isAdmin ? '/admin/orders' : '/orders';

  if (!order) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center">
        <h2 className="text-xl font-bold mb-2">Không tìm thấy đơn hàng</h2>
        <Link href={backHref} className="text-sm font-semibold text-brand-blue hover:underline">
          Xem danh sách đơn hàng
        </Link>
      </div>
    );
  }

  const isCancelled = order.status === 'cancelled';
  const statusInfo = getOrderStatus(order.status);
  const paymentInfo = getPaymentStatus(order.paymentStatus);
  const canCancel =
    ['pending', 'confirmed'].includes(order.status) &&
    !['paid', 'need_refund', 'refunded'].includes(order.paymentStatus);
  const canReview = !isAdmin && order.status === 'delivered';

  const shortOrderId = `#${String(order._id).slice(-8).toUpperCase()}`;
  const expectedAmount =
    order.paymentInfo?.expectedAmount ?? order.payment?.expectedAmount ?? order.total ?? 0;
  const paidAmount = order.paymentInfo?.paidAmount ?? order.paidAmount ?? 0;
  const overpaidAmount = order.paymentInfo?.overpaidAmount ?? order.overpaidAmount ?? 0;
  const remainingAmount =
    order.paymentInfo?.remainingAmount ??
    (paidAmount > 0 ? Math.max(0, expectedAmount - paidAmount) : order.total ?? 0);

  const remainingMs =
    hasValidExpiry && nowMs !== null ? Math.max(0, expiresAtMs - nowMs) : null;
  const isExpired = remainingMs !== null && remainingMs <= 0;
  const isUrgent = remainingMs !== null && remainingMs > 0 && remainingMs <= 3 * 60 * 1000;

  // Tính tỷ lệ thanh nối tiến độ nằm ngang giữa 4 bước xử lý đơn
  const completedSegments = Math.max(0, Math.min(TIMELINE_STEPS.length - 1, statusInfo.step - 1));
  const progressPercent = (completedSegments / (TIMELINE_STEPS.length - 1)) * 100;

  return (
    <div className="max-w-4xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8 space-y-5">
      {/* Thanh điều hướng và mã đơn gọn 1 hàng kiểu Shopee */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-neutral-200/80 dark:border-neutral-800">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-neutral-700 dark:text-neutral-200 hover:text-brand-blue transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{isAdmin ? 'Quản lý đơn hàng' : 'Đơn hàng của tôi'}</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs">
            <span className="text-neutral-500">Mã đơn:</span>
            <span className="font-mono font-bold text-neutral-900 dark:text-white">
              {order.orderCode || shortOrderId}
            </span>
            <button
              type="button"
              onClick={handleCopyOrderCode}
              title="Sao chép mã đơn hàng"
              className="p-0.5 text-neutral-500 hover:text-brand-blue transition-colors cursor-pointer"
            >
              {copiedCode ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ring-1 ring-inset ring-black/5 ${statusInfo.badge}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dot}`} />
            {statusInfo.label}
          </span>
        </div>
      </div>

      {/* Khối tiến độ đơn hàng có thanh nối liền mạch giữa 4 bước */}
      <div className="p-5 sm:p-7 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
        {isCancelled ? (
          <div className="flex items-start gap-3 text-rose-800 dark:text-rose-200">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <XCircle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold">Đơn hàng đã bị hủy</h1>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5 text-pretty">
                Sản phẩm và mã giảm giá (nếu có) đã được hoàn trả lại kho.
              </p>
            </div>
          </div>
        ) : (
          <div className="relative">
            {/* Thanh nối ngang nền và thanh tiến độ đã đi qua trên màn hình từ sm trở lên */}
            <div
              aria-hidden="true"
              className="hidden sm:block absolute top-[18px] left-[12.5%] right-[12.5%] h-0.5 bg-neutral-200 dark:bg-neutral-800"
            >
              <div
                className="h-full bg-brand-blue transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 sm:gap-2 relative z-10">
              {TIMELINE_STEPS.map((step, idx) => {
                const isPassed = statusInfo.step >= idx + 1;
                const isCurrent = statusInfo.step === idx + 1;

                return (
                  <div
                    key={step.key}
                    className="flex sm:flex-col items-center sm:text-center gap-3 sm:gap-2"
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 text-xs font-bold border-2 transition-colors ${
                        isPassed
                          ? 'bg-brand-blue border-brand-blue text-white shadow-xs'
                          : 'bg-white dark:bg-neutral-900 border-neutral-200 dark:border-neutral-700 text-neutral-400'
                      }`}
                    >
                      {isPassed ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                    </div>

                    <div className="min-w-0">
                      <p
                        className={`text-xs font-bold ${
                          isCurrent
                            ? 'text-brand-blue'
                            : isPassed
                            ? 'text-neutral-900 dark:text-white'
                            : 'text-neutral-400'
                        }`}
                      >
                        {step.title}
                      </p>
                      <p className="text-[11px] text-neutral-500 mt-0.5 leading-snug">
                        {step.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Thanh hành động thanh toán nổi bật khi đơn chuyển khoản đang chờ thanh toán */}
      {isWaitingBankPayment && (
        <div className="p-5 sm:p-6 rounded-3xl bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200/80 dark:border-blue-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-neutral-900 dark:text-white">
                <QrCode className="w-4 h-4 text-brand-blue shrink-0" />
                {order.paymentStatus === 'partially_paid'
                  ? 'Cần thanh toán bổ sung qua VietQR'
                  : 'Đơn hàng đang chờ thanh toán VietQR'}
              </span>

              {hasValidExpiry && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                    isExpired || isUrgent
                      ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                      : 'bg-white dark:bg-neutral-900 text-brand-blue border border-blue-200/80 dark:border-blue-800'
                  }`}
                >
                  <Clock className="w-3 h-3 shrink-0" />
                  {nowMs === null
                    ? '--:--'
                    : isExpired
                    ? 'Hết hạn giữ chỗ'
                    : `Còn ${formatPaymentCountdown(remainingMs)}`}
                </span>
              )}
            </div>

            <p className="text-xs text-neutral-600 dark:text-neutral-300 tabular-nums">
              Số tiền cần thanh toán:{' '}
              <strong className="text-sm text-brand-blue">{formatVND(remainingAmount)}</strong>
              {order.orderCode ? ` • Nội dung CK: ${order.orderCode}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canCancel && (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-900 hover:bg-rose-50 dark:hover:bg-rose-950/30 border border-neutral-200 dark:border-neutral-700 text-neutral-700 hover:text-rose-700 dark:text-neutral-300 text-xs font-bold transition-colors cursor-pointer"
              >
                Hủy đơn
              </button>
            )}

            <Link
              href={`/checkout/payment/${order._id}`}
              className="px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 shadow-sm"
            >
              <span>Thanh toán ngay</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* Banner trạng thái chuyển khoản (thanh toán một phần, đã trả, thừa tiền, hoàn tiền) — không nhồi hộp QR */}
      {order.paymentMethod === 'bank' && <SepayPaymentBox order={order} hideActiveQr={true} />}

      {/* Khối 2 ô ngang cân đối 50/50: Địa chỉ nhận hàng và Thông tin thanh toán */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
        <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-brand-blue" />
            Địa chỉ nhận hàng
          </h2>
          <div className="space-y-1">
            <p className="text-sm font-bold text-neutral-900 dark:text-white">
              {order.shippingAddress?.fullName}
            </p>
            <p className="text-xs text-neutral-500 tabular-nums">
              {order.shippingAddress?.phone}
            </p>
            <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed pt-1 text-pretty">
              {order.shippingAddress?.address}
            </p>
          </div>
        </div>

        <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-brand-blue" />
            Thông tin thanh toán
          </h2>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Hình thức</span>
              <span className="font-semibold text-neutral-900 dark:text-white text-right">
                {getPaymentMethodLabel(order.paymentMethod)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Trạng thái</span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ring-1 ring-inset ring-black/5 ${paymentInfo.badge}`}
              >
                {paymentInfo.label}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 tabular-nums">
              <span className="text-neutral-500">Thời gian đặt</span>
              <span className="font-medium text-neutral-800 dark:text-neutral-200">
                {formatDate(order.createdAt, true)}
              </span>
            </div>

            {order.paymentMethod === 'bank' && paidAmount + overpaidAmount > 0 && (
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <span className="text-neutral-500">Đã nhận</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {formatVND(paidAmount + overpaidAmount)}
                </span>
              </div>
            )}

            {order.paymentMethod === 'bank' && overpaidAmount > 0 && (
              <div className="flex items-center justify-between gap-2 tabular-nums">
                <span className="text-neutral-500">Chuyển thừa</span>
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  {formatVND(overpaidAmount)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Card danh sách sản phẩm và tổng kết tài chính dạng hóa đơn */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
            <Package className="w-4 h-4 text-brand-blue" />
            Sản phẩm đã đặt ({order.items?.length || 0})
          </h2>
          <span className="text-xs font-mono text-neutral-400">{shortOrderId}</span>
        </div>

        <div className="px-5 sm:px-6 divide-y divide-neutral-100 dark:divide-neutral-800">
          {order.items?.map((item, idx) => (
            <div key={idx} className="py-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-neutral-100 dark:bg-neutral-800 text-neutral-500 flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <Link
                    href={`/products/${item.productId}`}
                    className="text-sm font-bold text-neutral-900 dark:text-white hover:text-brand-blue transition-colors line-clamp-1"
                  >
                    {item.name}
                  </Link>
                  <p className="text-xs text-neutral-500 mt-0.5 tabular-nums">
                    {formatVND(item.price)} × {item.quantity}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="text-sm font-bold text-neutral-900 dark:text-white tabular-nums whitespace-nowrap">
                  {formatVND(item.price * item.quantity)}
                </span>
                {/* Nút đánh giá trực tiếp từng sản phẩm khi đơn hàng đã giao thành công */}
                {canReview && (
                  <button
                    type="button"
                    onClick={() => handleOpenReviewModal(item)}
                    className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <Star className="w-3.5 h-3.5 fill-current" />
                    {reviewedProductIds[String(item.productId)] ? 'Đánh giá lại' : 'Đánh giá'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Bảng tổng tiền căn phải gọn gàng kiểu hóa đơn Shopee */}
        <div className="px-5 sm:px-6 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800">
          <div className="max-w-sm ml-auto space-y-2 text-xs sm:text-sm tabular-nums">
            <div className="flex items-center justify-between text-neutral-500">
              <span>Tiền hàng</span>
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 whitespace-nowrap">
                {formatVND(order.subtotal)}
              </span>
            </div>

            {order.discount > 0 && (
              <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
                <span>Mã giảm giá ({order.promotionCode})</span>
                <span className="font-bold whitespace-nowrap">- {formatVND(order.discount)}</span>
              </div>
            )}

            <div className="flex items-center justify-between text-neutral-500">
              <span>Phí giao hàng</span>
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 whitespace-nowrap">
                {formatVND(order.shippingFee)}
              </span>
            </div>

            <div className="pt-3 border-t border-neutral-200/80 dark:border-neutral-700 flex items-baseline justify-between gap-4">
              <span className="text-sm sm:text-base font-bold text-neutral-900 dark:text-white">
                Tổng tiền thanh toán
              </span>
              <span className="text-xl sm:text-2xl font-black text-brand-blue whitespace-nowrap">
                {formatVND(order.total)}
              </span>
            </div>
          </div>

          {/* Thanh hành động đáy cho đơn không nằm trong trạng thái chờ VietQR (ví dụ COD chờ duyệt) */}
          {canCancel && !isWaitingBankPayment && (
            <div className="mt-5 pt-4 border-t border-neutral-200/70 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-neutral-500">
                Bạn có thể hủy đơn khi chưa bàn giao cho đơn vị vận chuyển.
              </p>
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-white dark:bg-neutral-900 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs font-bold transition-colors cursor-pointer"
              >
                Hủy đơn hàng
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Hộp thoại xác nhận hủy đơn hàng */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl p-6 sm:p-8 max-w-sm w-full border border-neutral-200 dark:border-neutral-800 shadow-2xl space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-700 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center">
              <h3 className="text-base font-bold text-neutral-900 dark:text-white">
                Xác nhận hủy đơn hàng?
              </h3>
              <p className="text-sm/6 text-neutral-500 mt-2 text-pretty">
                Số lượng tồn kho và mã giảm giá (nếu có) sẽ được hoàn trả lại ngay lập tức.
                {order.paymentStatus === 'partially_paid' &&
                  ' Số tiền đã thanh toán một phần sẽ được chuyển sang hàng đợi chờ hoàn tiền.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setShowCancelModal(false)}
                className="py-2.5 px-4 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 cursor-pointer"
              >
                Không hủy
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelOrder}
                className="py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {cancelling ? 'Đang hủy...' : 'Đồng ý hủy'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Hộp thoại đánh giá sản phẩm ngay trên trang chi tiết đơn hàng */}
      {reviewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl p-6 max-w-md w-full border border-neutral-200 dark:border-neutral-800 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-neutral-900 dark:text-white">
                  Đánh giá sản phẩm
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5 truncate">
                  {reviewItem.name}
                </p>
              </div>
              <button
                type="button"
                disabled={reviewSubmitting}
                onClick={handleCloseReviewModal}
                aria-label="Đóng hộp thoại đánh giá"
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitReview} className="space-y-4">
              {/* Chọn số sao đánh giá từ 1 đến 5 */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 block">
                  Chất lượng sản phẩm
                </span>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((star) => {
                      const active = star <= (reviewHover || reviewRating);
                      return (
                        <button
                          key={star}
                          type="button"
                          onMouseEnter={() => setReviewHover(star)}
                          onMouseLeave={() => setReviewHover(0)}
                          onClick={() => setReviewRating(star)}
                          aria-label={`Chọn ${star} sao`}
                          className="p-1 cursor-pointer transition-transform hover:scale-110"
                        >
                          <Star
                            className={`w-7 h-7 ${
                              active ? 'text-amber-400 fill-amber-400' : 'text-neutral-300 dark:text-neutral-600'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                    {RATING_LABELS[reviewHover || reviewRating]}
                  </span>
                </div>
              </div>

              {/* Ô nhập nhận xét tùy chọn tối đa 1000 ký tự */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 block">
                  Nhận xét của bạn (không bắt buộc)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Chia sẻ cảm nhận về chất lượng sản phẩm, đóng gói, giao hàng..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/60 text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-brand-blue resize-none"
                />
              </div>

              {reviewError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{reviewError}</p>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={reviewSubmitting}
                  onClick={handleCloseReviewModal}
                  className="py-2.5 px-4 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={reviewSubmitting}
                  className="py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {reviewSubmitting ? 'Đang gửi...' : 'Gửi đánh giá'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
