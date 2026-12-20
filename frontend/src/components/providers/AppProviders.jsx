'use client';

import { AuthProvider } from '@/context/AuthContext';
import { CartProvider } from '@/context/CartContext';
import { ChatPageProvider } from '@/context/ChatPageContext';
import { ToastProvider } from '@/context/ToastContext';

export default function AppProviders({ children }) {
  return (
    <ToastProvider>
      <AuthProvider>
        <CartProvider>
          <ChatPageProvider>{children}</ChatPageProvider>
        </CartProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
