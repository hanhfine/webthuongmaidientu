'use client';

// Thanh tiến trình mảnh ở mép trên màn hình báo hiệu đang chuyển trang
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

// Hiển thị thanh tiến trình khi người dùng bấm liên kết nội bộ trong ứng dụng
export default function RouteProgressBar() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const trickleTimerRef = useRef(null);
  const hideTimerRef = useRef(null);
  const safetyTimerRef = useRef(null);

  // Dọn toàn bộ bộ hẹn giờ đang chạy
  const clearTimers = () => {
    if (trickleTimerRef.current) clearInterval(trickleTimerRef.current);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
    trickleTimerRef.current = null;
    hideTimerRef.current = null;
    safetyTimerRef.current = null;
  };

  // Kết thúc thanh tiến trình khi route mới đã tải xong
  const finishProgress = () => {
    clearTimers();
    setProgress(100);
    hideTimerRef.current = setTimeout(() => {
      setVisible(false);
      setProgress(0);
    }, 220);
  };

  // Bắt đầu chạy thanh tiến trình ngay khi người dùng click link nội bộ khác route hiện tại
  const startProgress = () => {
    clearTimers();
    setVisible(true);
    setProgress(22);

    trickleTimerRef.current = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 88) return prev;
        const step = prev < 55 ? 9 : 4;
        return Math.min(88, prev + step);
      });
    }, 180);

    // Tự kết thúc nếu điều hướng bị hủy hoặc mất quá lâu
    safetyTimerRef.current = setTimeout(() => {
      finishProgress();
    }, 8000);
  };

  // Lắng nghe click trên thẻ <a> nội bộ để kích hoạt phản hồi tức thì
  useEffect(() => {
    const handleDocumentClick = (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!anchor) return;
      if (anchor.getAttribute('target') === '_blank' || anchor.hasAttribute('download')) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) return;

      try {
        const targetUrl = new URL(anchor.href, window.location.href);
        if (targetUrl.origin !== window.location.origin) return;
        // Chỉ chạy thanh tiến trình khi đổi pathname (không chạy cho query cùng trang)
        if (targetUrl.pathname === window.location.pathname) return;
        startProgress();
      } catch {
        // Bỏ qua URL không hợp lệ
      }
    };

    document.addEventListener('click', handleDocumentClick, true);
    return () => {
      document.removeEventListener('click', handleDocumentClick, true);
      clearTimers();
    };
  }, []);

  // Hoàn tất thanh tiến trình mỗi khi pathname thay đổi
  useEffect(() => {
    if (visible) {
      finishProgress();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  if (!visible) return null;

  return (
    <div
      role="progressbar"
      aria-label="Đang tải trang"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress)}
      className="fixed top-0 left-0 right-0 z-[100] h-[3px] pointer-events-none bg-transparent"
    >
      <div
        className="h-full bg-brand-blue shadow-[0_0_8px_rgba(0,113,227,0.45)] transition-[width,opacity] duration-200 ease-out"
        style={{ width: `${progress}%`, opacity: progress >= 100 ? 0 : 1 }}
      />
    </div>
  );
}
