'use client';

import { usePathname } from 'next/navigation';
import Header from './Header';
import Footer from './Footer';
import RouteProgressBar from './RouteProgressBar';
import ChatWidget from '@/components/chat/ChatWidget';

const HIDDEN_CHAT_PREFIXES = ['/admin', '/login', '/register', '/profile', '/security', '/checkout'];

// Kiểm tra đường dẫn có cần ẩn nút trợ lý mua sắm hay không (chuẩn hóa dấu / cuối)
export function shouldHideChatWidget(pathname) {
  if (!pathname) return false;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const prefix of HIDDEN_CHAT_PREFIXES) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  // Ẩn trên trang chi tiết đơn hàng (/orders/...) nhưng vẫn giữ trên /orders
  if (normalized.startsWith('/orders/')) {
    return true;
  }
  return false;
}

export default function LayoutShell({ children }) {
  const pathname = usePathname();
  const isAdminRoute = pathname?.startsWith('/admin');
  const isAuthRoute = pathname === '/login' || pathname === '/register';

  if (isAdminRoute) {
    return (
      <>
        <RouteProgressBar />
        <main className="flex-1 flex flex-col min-h-screen bg-[#f8f9fa]">{children}</main>
      </>
    );
  }

  if (isAuthRoute) {
    return (
      <>
        <RouteProgressBar />
        <main className="flex-1 flex flex-col min-h-screen bg-[#0c0d0e]">{children}</main>
      </>
    );
  }

  const hideChat = shouldHideChatWidget(pathname);

  return (
    <>
      <RouteProgressBar />
      <Header />
      <div className="flex-1 flex flex-col min-w-0 w-full">{children}</div>
      <Footer />
      {!hideChat && <ChatWidget />}
    </>
  );
}
