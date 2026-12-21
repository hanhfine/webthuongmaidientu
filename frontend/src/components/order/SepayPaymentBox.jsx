// Khối hiển thị trạng thái và hướng dẫn chuyển khoản VietQR (SePay) theo tông sáng đồng bộ TechStore
'use client';

import { useState, useEffect, useRef } from 'react';
import {
  QrCode,
  Copy,
  Check,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Info,
  Download,
} from 'lucide-react';
import { formatVND, formatDate } from '@/lib/format';
import { useToast } from '@/context/ToastContext';

// Định dạng mili-giây đếm ngược thành chuỗi MM:SS hoặc HH:MM:SS
export function formatPaymentCountdown(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

// Sao chép chuỗi vào clipboard kèm phương án dự phòng cho trình duyệt cũ
export async function copyTextValue(value) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
  }
}

// Hiển thị banner trạng thái thanh toán và khung mã VietQR (hỗ trợ ẩn phần QR khi chỉ cần banner)
export default function SepayPaymentBox({
  order,
  layout = 'stacked',
  hideActiveQr = false,
}) {
  const toast = useToast();
  const [copiedField, setCopiedField] = useState(null);
  const [qrLoadError, setQrLoadError] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [nowMs, setNowMs] = useState(null);
  const copyTimerRef = useRef(null);

  const isCancelled = order?.status === 'cancelled';
  const paymentStatus = order?.paymentStatus || 'pending';
  const bankInfo = order?.paymentInfo?.bank || null;
  const transferContent =
    order?.paymentInfo?.transferContent ||
    order?.orderCode ||
    (order?._id ? `DH${String(order._id).slice(-8).toUpperCase()}` : '');

  const expectedAmount =
    order?.paymentInfo?.expectedAmount ??
    order?.payment?.expectedAmount ??
    order?.total ??
    0;
  const paidAmount =
    order?.paymentInfo?.paidAmount ??
    order?.payment?.paidAmount ??
    order?.paidAmount ??
    0;
  const overpaidAmount =
    order?.paymentInfo?.overpaidAmount ??
    order?.payment?.overpaidAmount ??
    order?.overpaidAmount ??
    0;
  const totalReceivedAmount = paidAmount + overpaidAmount;
  const remainingAmount =
    order?.paymentInfo?.remainingAmount ??
    (paidAmount > 0 ? Math.max(0, expectedAmount - paidAmount) : order?.total ?? 0);

  const qrUrl = order?.paymentInfo?.qrUrl || '';
  const expiresAtRaw =
    (paymentStatus === 'partially_paid' && order?.payment?.partialGraceExpiresAt) ||
    order?.paymentInfo?.expiresAt ||
    order?.paymentExpiresAt ||
    order?.payment?.expiresAt ||
    null;

  const expiresAtMs = expiresAtRaw ? new Date(expiresAtRaw).getTime() : null;
  const hasValidExpiry = Boolean(expiresAtMs && Number.isFinite(expiresAtMs));
  const isWaitingPayment = !isCancelled && ['pending', 'partially_paid'].includes(paymentStatus);

  // Reset lỗi ảnh QR khi URL mã QR thay đổi
  useEffect(() => {
    setQrLoadError(false);
  }, [qrUrl]);

  // Dọn timer đặt lại trạng thái nút sao chép khi unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Cập nhật đồng hồ đếm ngược mỗi giây khi đơn đang chờ chuyển khoản
  useEffect(() => {
    if (hideActiveQr || !isWaitingPayment || !hasValidExpiry) {
      setNowMs(null);
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hideActiveQr, isWaitingPayment, hasValidExpiry, expiresAtMs]);

  if (!order || order.paymentMethod !== 'bank') {
    return null;
  }

  const remainingMs =
    hasValidExpiry && nowMs !== null ? Math.max(0, expiresAtMs - nowMs) : null;
  const isExpired = remainingMs !== null && remainingMs <= 0;
  const isCritical = remainingMs !== null && remainingMs > 0 && remainingMs <= 60 * 1000;
  const isWarning = remainingMs !== null && remainingMs > 60 * 1000 && remainingMs <= 3 * 60 * 1000;

  // Chọn màu huy hiệu đếm ngược theo mức thời gian còn lại
  let countdownBadgeClass =
    'bg-blue-50 dark:bg-blue-950/50 text-brand-blue border border-blue-200/80 dark:border-blue-800';
  if (isExpired || isCritical) {
    countdownBadgeClass =
      'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 animate-pulse';
  } else if (isWarning) {
    countdownBadgeClass =
      'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800';
  }

  // Sao chép từng trường thông tin ngân hàng kèm thông báo phản hồi
  const handleCopy = async (field, value, label) => {
    try {
      await copyTextValue(String(value));
      setCopiedField(field);
      toast.success(`Đã sao chép ${label}`);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedField(null);
      }, 2000);
    } catch {
      toast.error('Không thể sao chép tự động, vui lòng sao chép thủ công');
    }
  };

  // Tải ảnh mã VietQR xuống máy hoặc mở tab mới nếu máy chủ ảnh chặn CORS
  const handleDownloadQr = async () => {
    if (!qrUrl || downloadingQr) return;
    try {
      setDownloadingQr(true);
      const response = await fetch(qrUrl);
      if (!response.ok) {
        throw new Error('Không tải được ảnh QR');
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `VietQR-${transferContent || 'TechStore'}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(objectUrl);
      toast.success('Đã tải mã VietQR xuống thiết bị');
    } catch {
      window.open(qrUrl, '_blank', 'noopener,noreferrer');
      toast.info('Đã mở ảnh mã VietQR ở tab mới để bạn lưu về máy');
    } finally {
      setDownloadingQr(false);
    }
  };

  const isSplitLayout = layout === 'split';
  const showActiveQrCard = !hideActiveQr && isWaitingPayment;
  const hasBanner =
    (paymentStatus === 'partially_paid' && !isCancelled) ||
    paymentStatus === 'need_refund' ||
    paymentStatus === 'refunded' ||
    paymentStatus === 'paid';

  if (!hasBanner && !showActiveQrCard) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* Banner thanh toán một phần */}
      {paymentStatus === 'partially_paid' && !isCancelled && (
        <div className="p-4 rounded-2xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900/50 text-orange-900 dark:text-orange-200 space-y-1.5 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
            <span>Đã nhận thanh toán một phần</span>
          </div>
          <p className="leading-relaxed tabular-nums">
            Hệ thống đã ghi nhận <strong>{formatVND(paidAmount)}</strong> /{' '}
            <strong>{formatVND(expectedAmount)}</strong>. Vui lòng chuyển bổ sung đúng số tiền còn thiếu{' '}
            <strong className="text-orange-700 dark:text-orange-300">
              {formatVND(remainingAmount)}
            </strong>{' '}
            với cùng nội dung <code className="font-mono font-bold">{transferContent}</code> để hoàn tất đơn hàng.
          </p>
        </div>
      )}

      {/* Banner chờ hoàn tiền */}
      {paymentStatus === 'need_refund' && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-900 dark:text-rose-200 space-y-1.5 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <RotateCcw className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>Đang chờ hoàn tiền</span>
          </div>
          <p className="leading-relaxed tabular-nums">
            Đơn hàng đã hủy hoặc quá hạn giữ chỗ (hoặc sản phẩm đã hết hàng khi giao dịch chuyển khoản tới muộn). Hệ thống đã ghi nhận tổng số tiền{' '}
            <strong>{formatVND(totalReceivedAmount)}</strong> và đã chuyển bộ phận CSKH xử lý hoàn tiền lại cho bạn.
          </p>
        </div>
      )}

      {/* Banner đã hoàn tiền xong */}
      {paymentStatus === 'refunded' && (
        <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/50 text-indigo-900 dark:text-indigo-200 space-y-1.5 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>Đã hoàn tiền xong</span>
          </div>
          <p className="leading-relaxed tabular-nums">
            Khoản thanh toán <strong>{formatVND(totalReceivedAmount)}</strong> đã được quản trị viên xác nhận hoàn lại.
            {order?.payment?.refundedAt ? ` (${formatDate(order.payment.refundedAt, true)})` : ''}
          </p>
          {order?.payment?.refundNote && (
            <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
              Ghi chú: {order.payment.refundNote}
            </p>
          )}
        </div>
      )}

      {/* Banner thanh toán thành công và ghi nhận chuyển thừa nếu có */}
      {paymentStatus === 'paid' && (
        <div className="space-y-2.5">
          <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200 space-y-1 text-xs">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Đã thanh toán thành công qua chuyển khoản</span>
            </div>
            <p className="tabular-nums text-emerald-800 dark:text-emerald-300">
              Số tiền đã xác nhận: <strong>{formatVND(paidAmount || expectedAmount)}</strong>
              {order?.payment?.paidAt ? ` • Lúc ${formatDate(order.payment.paidAt, true)}` : ''}
            </p>
          </div>

          {overpaidAmount > 0 && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200 space-y-1 text-xs">
              <div className="flex items-center gap-2 font-bold">
                <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Ghi nhận chuyển thừa tiền</span>
              </div>
              <p className="leading-relaxed tabular-nums">
                Bạn đã chuyển dư <strong>{formatVND(overpaidAmount)}</strong> so với giá trị đơn hàng. Bộ phận CSKH/Kế toán đã ghi nhận và sẽ liên hệ hoàn lại phần tiền thừa này.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Khối VietQR tông sáng đồng bộ giao diện TechStore */}
      {showActiveQrCard && (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6 py-4 bg-neutral-50/90 dark:bg-neutral-800/40 border-b border-neutral-200/70 dark:border-neutral-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-brand-blue flex items-center justify-center shrink-0">
                <QrCode className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Chuyển khoản nhanh VietQR
                </h2>
                <p className="text-[11px] text-neutral-500">
                  Tự động xác nhận giao dịch qua SePay
                </p>
              </div>
            </div>

            {hasValidExpiry && (
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold tabular-nums ${countdownBadgeClass}`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                {nowMs === null
                  ? '--:--'
                  : isExpired
                  ? 'Hết hạn giữ chỗ'
                  : `Còn lại: ${formatPaymentCountdown(remainingMs)}`}
              </span>
            )}
          </div>

          <div className="p-5 sm:p-7 space-y-5">
            {isExpired && (
              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-800 dark:text-rose-200 text-xs leading-relaxed">
                Thời gian giữ chỗ tồn kho đã hết. Nếu bạn vừa chuyển khoản xong, hệ thống vẫn sẽ kiểm tra giao dịch cuối cùng và tự động xử lý hoặc chuyển hoàn tiền nếu hết hàng.
              </div>
            )}

            <div className={isSplitLayout ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center' : 'space-y-5'}>
              {/* Cột hiển thị ảnh QR và nút tải xuống */}
              <div className={isSplitLayout ? 'lg:col-span-5' : ''}>
                {qrUrl && !qrLoadError ? (
                  <div className="flex flex-col items-center justify-center rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/80 dark:border-neutral-700/70 p-5 text-center">
                    <div className="bg-white p-3 rounded-2xl border border-neutral-200/70 shadow-xs">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={qrUrl}
                        alt={`Mã VietQR thanh toán đơn ${transferContent}`}
                        onError={() => setQrLoadError(true)}
                        className={
                          isSplitLayout
                            ? 'w-52 h-52 sm:w-60 sm:h-60 object-contain rounded-lg'
                            : 'w-48 h-48 object-contain rounded-lg'
                        }
                      />
                    </div>
                    <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300 mt-3 max-w-[240px]">
                      Mở ứng dụng ngân hàng và quét mã để điền sẵn số tiền & nội dung
                    </p>
                    <button
                      type="button"
                      onClick={handleDownloadQr}
                      disabled={downloadingQr}
                      className="mt-3.5 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-brand-blue" />
                      <span>{downloadingQr ? 'Đang tải...' : 'Tải mã QR'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/80 dark:border-neutral-700 text-center text-xs text-neutral-600 dark:text-neutral-300 space-y-1.5">
                    <QrCode className="w-8 h-8 text-brand-blue mx-auto" />
                    <p className="font-bold text-neutral-900 dark:text-white">
                      Chuyển khoản theo thông tin bên cạnh
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      Vui lòng nhập chính xác số tiền và nội dung chuyển khoản để hệ thống tự động xác nhận.
                    </p>
                  </div>
                )}
              </div>

              {/* Cột thông tin tài khoản, nút sao chép từng trường và trạng thái lắng nghe */}
              <div className={isSplitLayout ? 'lg:col-span-7 space-y-3' : 'space-y-3'}>
                {(bankInfo?.name || bankInfo?.holder) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {bankInfo?.name && (
                      <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-700/70">
                        <span className="text-[11px] text-neutral-500 block">Ngân hàng</span>
                        <span className="font-bold text-neutral-900 dark:text-white mt-0.5 block">
                          {bankInfo.name}
                          {bankInfo.code ? ` (${bankInfo.code})` : ''}
                        </span>
                      </div>
                    )}

                    {bankInfo?.holder && (
                      <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-700/70">
                        <span className="text-[11px] text-neutral-500 block">Chủ tài khoản</span>
                        <span className="font-bold text-neutral-900 dark:text-white uppercase mt-0.5 block">
                          {bankInfo.holder}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {bankInfo?.account && (
                  <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/80 dark:border-neutral-700/70">
                    <div className="min-w-0">
                      <span className="text-[11px] text-neutral-500 block">Số tài khoản</span>
                      <span className="font-mono font-bold text-sm sm:text-base text-neutral-900 dark:text-white tracking-wider">
                        {bankInfo.account}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('account', bankInfo.account, 'số tài khoản')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-200 transition-colors shrink-0 cursor-pointer"
                    >
                      {copiedField === 'account' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-600">Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Sao chép</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/80 dark:border-neutral-700/70">
                  <div className="min-w-0">
                    <span className="text-[11px] text-neutral-500 block">
                      {paymentStatus === 'partially_paid' ? 'Số tiền cần chuyển thêm' : 'Số tiền cần chuyển'}
                    </span>
                    <span className="font-black text-lg text-brand-blue tabular-nums whitespace-nowrap">
                      {formatVND(remainingAmount)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('amount', remainingAmount, 'số tiền')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-200 transition-colors shrink-0 cursor-pointer"
                  >
                    {copiedField === 'amount' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-600">Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/90 dark:border-blue-800/70">
                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold text-brand-blue block">
                      Nội dung chuyển khoản (giữ nguyên để tự động xác nhận)
                    </span>
                    <span className="font-mono font-black text-sm sm:text-base text-neutral-900 dark:text-white tracking-wide break-all">
                      {transferContent}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy('content', transferContent, 'nội dung chuyển khoản')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-xs font-bold text-white transition-colors shrink-0 cursor-pointer"
                  >
                    {copiedField === 'content' ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/40 text-xs text-emerald-800 dark:text-emerald-300">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  <span>
                    Đang chờ xác nhận giao dịch — màn hình sẽ tự động cập nhật ngay khi tiền về.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
