// Hook lắng nghe trạng thái thanh toán chuyển khoản theo thời gian thực qua SSE và polling dự phòng
'use client';

import { useEffect, useRef } from 'react';
import api from '@/lib/api';

const TERMINAL_PAYMENT_STATUSES = new Set(['paid', 'need_refund', 'refunded', 'unpaid']);
const POLL_INTERVAL_MS = 4000;
const EXPIRY_GRACE_MS = 2 * 60 * 1000;
const SSE_OPEN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 2147483647;

const PAYMENT_STATE_TO_ORDER_PAYMENT_STATUS = {
  PENDING_PAYMENT: 'pending',
  PARTIALLY_PAID: 'partially_paid',
  PAID: 'paid',
  CANCELLED: 'unpaid',
  NEED_REFUND: 'need_refund',
  REFUNDED: 'refunded',
};

// Theo dõi SSE và polling dự phòng cho đơn hàng chuyển khoản đang chờ thanh toán
export default function useOrderPaymentStream({ order, setOrder, user, isAdmin, toast }) {
  const latestOrderRef = useRef(order);

  // Đồng bộ bản ghi đơn hàng mới nhất vào ref để so sánh thay đổi
  useEffect(() => {
    latestOrderRef.current = order;
  }, [order]);

  // Mở kết nối SSE và tự chuyển sang polling khi cần cho tới khi đơn chốt trạng thái
  useEffect(() => {
    if (!order?._id || !user) return;
    if (order.paymentMethod !== 'bank') return;
    if (!['pending', 'partially_paid'].includes(order.paymentStatus)) return;
    if (order.status === 'cancelled') return;

    const expiryRaw =
      (order.paymentStatus === 'partially_paid' && order.payment?.partialGraceExpiresAt) ||
      order.paymentInfo?.expiresAt ||
      order.paymentExpiresAt ||
      order.payment?.expiresAt ||
      null;
    const expiryMs = expiryRaw ? new Date(expiryRaw).getTime() : null;
    const hardStopMs =
      expiryMs && Number.isFinite(expiryMs) ? expiryMs + EXPIRY_GRACE_MS : null;

    if (hardStopMs && Date.now() >= hardStopMs) {
      return;
    }

    let cancelled = false;
    let fetching = false;
    let eventSource = null;
    let pollTimer = null;
    let sseOpenTimeout = null;
    let graceTimer = null;

    const endpoint = isAdmin ? `/api/admin/orders/${order._id}` : `/api/orders/${order._id}`;

    // Kiểm tra đã vượt quá thời gian ân hạn sau khi hết hạn giữ chỗ chưa
    const isHardStopped = () => {
      return Boolean(hardStopMs && Date.now() >= hardStopMs);
    };

    // Dọn toàn bộ kết nối SSE và các bộ hẹn giờ đang chạy
    const stopAll = () => {
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (sseOpenTimeout) {
        clearTimeout(sseOpenTimeout);
        sseOpenTimeout = null;
      }
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
    };

    // Cập nhật đơn hàng mới và hiển thị toast nếu trạng thái thanh toán thay đổi
    const applyUpdatedOrder = (fresh) => {
      if (cancelled || !fresh || !fresh._id) return;

      const prev = latestOrderRef.current;
      latestOrderRef.current = fresh;
      setOrder(fresh);

      if (prev && fresh.paymentStatus !== prev.paymentStatus) {
        if (fresh.paymentStatus === 'paid') {
          toast.success('Đã nhận thanh toán thành công! Đơn hàng đã được xác nhận.');
        } else if (fresh.paymentStatus === 'partially_paid') {
          toast.info('Hệ thống đã ghi nhận khoản thanh toán một phần.');
        } else if (fresh.paymentStatus === 'need_refund') {
          toast.error('Đơn hàng đã chuyển sang trạng thái chờ hoàn tiền.');
        } else if (fresh.status === 'cancelled') {
          toast.info('Đơn hàng đã bị hủy do quá hạn thanh toán.');
        }
      } else if (
        prev &&
        (fresh.paidAmount ?? 0) > (prev.paidAmount ?? 0) &&
        fresh.paymentStatus === 'partially_paid'
      ) {
        toast.info('Hệ thống vừa ghi nhận thêm một khoản chuyển khoản.');
      }

      if (TERMINAL_PAYMENT_STATUSES.has(fresh.paymentStatus) || fresh.status === 'cancelled') {
        stopAll();
      }
    };

    // Gọi lại API lấy bản ghi đơn hàng mới nhất
    const fetchLatestOrder = async ({ force = false } = {}) => {
      if (cancelled || fetching) return;
      if (!force && isHardStopped()) {
        stopAll();
        return;
      }

      try {
        fetching = true;
        const fresh = await api.get(endpoint);
        applyUpdatedOrder(fresh);
      } catch {
        // Bỏ qua lỗi mạng tạm thời trong lúc polling dự phòng
      } finally {
        fetching = false;
      }
    };

    // Dừng polling khi SSE hoạt động ổn định
    const stopPollingFallback = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    // Bật polling dự phòng theo chu kỳ khi SSE không khả dụng hoặc mất kết nối
    const startPollingFallback = () => {
      if (cancelled || pollTimer || isHardStopped()) return;
      pollTimer = setInterval(() => {
        if (isHardStopped()) {
          stopAll();
          return;
        }
        fetchLatestOrder();
      }, POLL_INTERVAL_MS);
    };

    // Khởi tạo kết nối SSE tới backend hoặc chuyển thẳng sang polling nếu trình duyệt không hỗ trợ
    if (typeof EventSource !== 'undefined') {
      eventSource = new EventSource(`/api/orders/${order._id}/events`, {
        withCredentials: true,
      });

      sseOpenTimeout = setTimeout(() => {
        if (!cancelled && eventSource && eventSource.readyState !== EventSource.OPEN) {
          startPollingFallback();
        }
      }, SSE_OPEN_TIMEOUT_MS);

      eventSource.onopen = () => {
        if (sseOpenTimeout) {
          clearTimeout(sseOpenTimeout);
          sseOpenTimeout = null;
        }
        stopPollingFallback();
      };

      // Phân tích sự kiện SSE và đồng bộ lại đơn hàng khi có thay đổi đáng kể
      const handleSsePayload = (event) => {
        if (cancelled) return;
        let payload = null;
        try {
          payload = event?.data ? JSON.parse(event.data) : null;
        } catch {
          payload = null;
        }
        if (!payload) return;

        const current = latestOrderRef.current;
        const mappedFromPaymentState = PAYMENT_STATE_TO_ORDER_PAYMENT_STATUS[payload.status];
        const nextPayStatus =
          payload.paymentStatus ?? mappedFromPaymentState ?? payload.order?.paymentStatus;
        const nextOrdStatus =
          payload.orderStatus ??
          payload.order?.status ??
          (!mappedFromPaymentState ? payload.status : undefined);
        const nextPaid = payload.paidAmount ?? payload.order?.paidAmount;
        const nextOverpaid = payload.overpaidAmount ?? payload.order?.overpaidAmount;

        const hasMeaningfulChange =
          !current ||
          (nextPayStatus && nextPayStatus !== current.paymentStatus) ||
          (nextOrdStatus && nextOrdStatus !== current.status) ||
          (typeof nextPaid === 'number' && nextPaid !== (current.paidAmount ?? 0)) ||
          (typeof nextOverpaid === 'number' && nextOverpaid !== (current.overpaidAmount ?? 0));

        if (hasMeaningfulChange) {
          stopPollingFallback();
          if (payload._id && Array.isArray(payload.items) && payload.paymentInfo) {
            applyUpdatedOrder(payload);
          } else {
            fetchLatestOrder();
          }
        }
      };

      eventSource.addEventListener('payment_update', handleSsePayload);
      eventSource.onmessage = handleSsePayload;

      eventSource.onerror = () => {
        if (cancelled) return;
        startPollingFallback();
      };
    } else {
      startPollingFallback();
    }

    // Kiểm tra lần cuối khi kết thúc thời gian ân hạn rồi dừng hẳn
    if (hardStopMs) {
      const msUntilHardStop = Math.min(Math.max(0, hardStopMs - Date.now()), MAX_TIMEOUT_MS);
      graceTimer = setTimeout(async () => {
        if (cancelled) return;
        await fetchLatestOrder({ force: true });
        stopAll();
      }, msUntilHardStop);
    }

    return () => {
      cancelled = true;
      stopAll();
    };
  }, [
    order?._id,
    order?.paymentMethod,
    order?.paymentStatus,
    order?.status,
    order?.paymentExpiresAt,
    order?.paymentInfo?.expiresAt,
    order?.payment?.expiresAt,
    order?.payment?.partialGraceExpiresAt,
    user,
    isAdmin,
    setOrder,
    toast,
  ]);
}
