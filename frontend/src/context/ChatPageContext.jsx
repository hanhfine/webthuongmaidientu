// Ngữ cảnh trang hiện tại cho trợ lý AI (lưu productId thật khi ở trang chi tiết sản phẩm)
'use client';

import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { usePathname } from 'next/navigation';

const ChatPageContext = createContext(null);

// Provider lưu thông tin sản phẩm đang xem và tự xóa khi đổi đường dẫn
export function ChatPageProvider({ children }) {
  const pathname = usePathname();
  const [pageProduct, setPageProduct] = useState(null);

  // Tự động xóa ngữ cảnh sản phẩm khi người dùng chuyển sang đường dẫn khác
  useEffect(() => {
    setPageProduct((prev) => {
      if (!prev) return null;
      return prev.pathname === pathname ? prev : null;
    });
  }, [pathname]);

  // Đăng ký sản phẩm đang xem trên trang chi tiết
  const setActiveProduct = useCallback((info) => {
    if (!info || !info.productId) {
      setPageProduct(null);
      return;
    }
    setPageProduct({
      productId: String(info.productId),
      productName: String(info.productName || ''),
      pathname: String(info.pathname || ''),
    });
  }, []);

  // Xóa sản phẩm đang xem (khi unmount trang chi tiết)
  const clearActiveProduct = useCallback((expectedProductId = null) => {
    setPageProduct((prev) => {
      if (!prev) return null;
      if (expectedProductId && prev.productId !== String(expectedProductId)) {
        return prev;
      }
      return null;
    });
  }, []);

  const value = useMemo(
    () => ({
      pageProduct,
      setActiveProduct,
      clearActiveProduct,
    }),
    [pageProduct, setActiveProduct, clearActiveProduct],
  );

  return <ChatPageContext.Provider value={value}>{children}</ChatPageContext.Provider>;
}

// Hook truy cập ngữ cảnh sản phẩm đang xem cho trợ lý AI
export function useChatPageContext() {
  const context = useContext(ChatPageContext);
  if (!context) {
    throw new Error('useChatPageContext phải được dùng bên trong ChatPageProvider');
  }
  return context;
}
