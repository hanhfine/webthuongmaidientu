// Nút nổi mở trợ lý mua sắm AI góc phải dưới (ẩn với admin và khi đang tải phiên đăng nhập)
'use client';

import { useState, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MessageCircle, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChatAssistant } from '@/hooks/useChatAssistant';
import ChatPanel from './ChatPanel';

// Đường cong chuyển động bất đối xứng kiểu Intercom/Apple: mở bung mềm, đóng thu gọn dứt khoát
const OPEN_EASE = [0.16, 1, 0.3, 1];
const CLOSE_EASE = [0.4, 0, 1, 1];

// Cấu hình hiệu ứng mở/đóng cho cửa sổ trợ lý neo từ góc dưới bên phải
const PANEL_OPEN_TRANSITION = {
  type: 'spring',
  stiffness: 380,
  damping: 28,
  mass: 0.85,
};

const PANEL_CLOSE_TRANSITION = {
  duration: 0.18,
  ease: CLOSE_EASE,
};

const ICON_MORPH_TRANSITION = {
  duration: 0.22,
  ease: OPEN_EASE,
};

const LABEL_SWAP_TRANSITION = {
  duration: 0.14,
  ease: OPEN_EASE,
};

// Widget trợ lý nổi quản lý đóng/mở kèm hiệu ứng chuyển động và trả focus khi nhấn Escape
export default function ChatWidget() {
  const pathname = usePathname();
  const { user, isAdmin, loading: authLoading } = useAuth();
  const assistant = useChatAssistant();
  const prefersReducedMotion = useReducedMotion();

  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const prevPathnameRef = useRef(pathname);

  // Tự thu gọn khung chat khi điều hướng sang trang chi tiết sản phẩm để không che nội dung trang
  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    if (open && pathname && pathname !== prev && pathname.startsWith('/products/')) {
      setOpen(false);
    }
  }, [pathname, open]);

  // Đóng khung chat bằng phím Escape và trả focus về nút mở
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        requestAnimationFrame(() => {
          triggerRef.current?.focus();
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  // Ẩn hoàn toàn widget khi đang tải auth hoặc tài khoản là admin
  if (authLoading || isAdmin) {
    return null;
  }

  // Đóng panel và trả focus về nút mở
  const handleClose = () => {
    setOpen(false);
    requestAnimationFrame(() => {
      triggerRef.current?.focus();
    });
  };

  // Xác định trạng thái hiệu ứng theo tùy chọn giảm chuyển động của hệ điều hành
  const panelInitial = prefersReducedMotion
    ? { opacity: 0 }
    : { opacity: 0, scale: 0.9, y: 16 };
  const panelAnimate = prefersReducedMotion
    ? { opacity: 1, transition: { duration: 0.1 } }
    : { opacity: 1, scale: 1, y: 0, transition: PANEL_OPEN_TRANSITION };
  const panelExit = prefersReducedMotion
    ? { opacity: 0, transition: { duration: 0.08 } }
    : { opacity: 0, scale: 0.92, y: 12, transition: PANEL_CLOSE_TRANSITION };

  const iconTransition = prefersReducedMotion ? { duration: 0 } : ICON_MORPH_TRANSITION;
  const labelTransition = prefersReducedMotion ? { duration: 0 } : LABEL_SWAP_TRANSITION;

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 flex flex-col items-end gap-3">
      {/* Bọc ChatPanel bằng AnimatePresence để chạy hiệu ứng bung/thu mượt khi đóng mở */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="techstore-chat-panel"
            initial={panelInitial}
            animate={panelAnimate}
            exit={panelExit}
            style={{ transformOrigin: 'bottom right' }}
            className="origin-bottom-right will-change-transform"
          >
            <ChatPanel
              user={user}
              assistant={assistant}
              onClose={handleClose}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Nút kích hoạt trợ lý có phản hồi nhấn và xoay chuyển mượt giữa icon Mở/Đóng */}
      <motion.button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        whileHover={prefersReducedMotion ? undefined : { scale: 1.04 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
        transition={{ duration: 0.15 }}
        aria-expanded={open}
        aria-label={open ? 'Thu gọn trợ lý mua sắm' : 'Mở trợ lý mua sắm TechStore'}
        className="inline-flex items-center gap-2 h-12 px-4 rounded-full bg-brand-blue text-white shadow-lg hover:bg-blue-700 hover:shadow-xl focus:outline-none focus:ring-2 focus:ring-brand-blue focus:ring-offset-2 transition-colors motion-reduce:transition-none"
      >
        <span className="relative w-5 h-5 shrink-0 flex items-center justify-center" aria-hidden="true">
          {/* Icon mở trò chuyện xoay và thu nhỏ khi chuyển sang trạng thái mở */}
          <motion.span
            className="absolute inset-0 flex items-center justify-center"
            initial={false}
            animate={{
              opacity: open ? 0 : 1,
              scale: open ? 0.5 : 1,
              rotate: open ? -90 : 0,
            }}
            transition={iconTransition}
          >
            <MessageCircle className="w-5 h-5" />
          </motion.span>

          {/* Icon đóng xoay vào vị trí khi khung trợ lý đang mở */}
          <motion.span
            className="absolute inset-0 flex items-center justify-center"
            initial={false}
            animate={{
              opacity: open ? 1 : 0,
              scale: open ? 1 : 0.5,
              rotate: open ? 0 : 90,
            }}
            transition={iconTransition}
          >
            <X className="w-5 h-5" />
          </motion.span>
        </span>

        {/* Nhãn chữ chuyển mượt giữa Trợ lý AI và Đóng trợ lý trên màn hình sm+ */}
        <span className="hidden sm:inline-flex items-center overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={open ? 'close-label' : 'open-label'}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={labelTransition}
              className="text-xs font-semibold whitespace-nowrap"
            >
              {open ? 'Đóng trợ lý' : 'Trợ lý AI'}
            </motion.span>
          </AnimatePresence>
        </span>
      </motion.button>
    </div>
  );
}
