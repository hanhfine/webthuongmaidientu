// Nút nổi mở trợ lý mua sắm AI góc phải dưới (ẩn với admin và khi đang tải phiên đăng nhập)
'use client';

import { useState, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { MessageCircle, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChatAssistant } from '@/hooks/useChatAssistant';
import ChatPanel from './ChatPanel';

// Widget trợ lý nổi quản lý đóng/mở và trả focus về nút kích hoạt khi nhấn Escape
export default function ChatWidget() {
  const pathname = usePathname();
  const { user, isAdmin, loading: authLoading } = useAuth();
  const assistant = useChatAssistant();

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

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 flex flex-col items-end gap-3">
      {open && (
        <ChatPanel
          user={user}
          assistant={assistant}
          onClose={handleClose}
        />
      )}

      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={open ? 'Thu gọn trợ lý mua sắm' : 'Mở trợ lý mua sắm TechStore'}
        className="inline-flex items-center gap-2 h-12 px-4 rounded-full bg-brand-blue text-white shadow-lg hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-brand-blue focus:ring-offset-2 transition-colors motion-reduce:transition-none"
      >
        {open ? (
          <>
            <X className="w-5 h-5" />
            <span className="text-xs font-semibold hidden sm:inline">Đóng trợ lý</span>
          </>
        ) : (
          <>
            <MessageCircle className="w-5 h-5" />
            <span className="text-xs font-semibold hidden sm:inline">Trợ lý AI</span>
          </>
        )}
      </button>
    </div>
  );
}
