'use client';

// Trang cài đặt bảo mật xác thực 2 bước (2FA - Google Authenticator)
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import TwoFactorSettings from '@/components/security/TwoFactorSettings';

// Khung xương tải trang bảo mật 2FA
function SecuritySkeleton() {
  return (
    <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 py-10" aria-busy="true" aria-label="Đang tải cài đặt bảo mật 2FA">
      <div className="h-4 w-44 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse mb-6" />
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 rounded-2xl overflow-hidden">
        <div className="px-6 sm:px-8 py-6 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <div className="h-6 w-48 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
            <div className="h-4 w-72 max-w-full rounded-md bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
          </div>
          <div className="h-7 w-28 rounded-full bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
        </div>
        <div className="px-6 sm:px-8 py-6 space-y-5">
          <div className="h-28 rounded-2xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="h-24 rounded-xl bg-neutral-100/80 dark:bg-neutral-800/60 animate-pulse" />
            <div className="h-24 rounded-xl bg-neutral-100/80 dark:bg-neutral-800/60 animate-pulse" />
            <div className="h-24 rounded-xl bg-neutral-100/80 dark:bg-neutral-800/60 animate-pulse" />
          </div>
        </div>
        <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800">
          <div className="h-10 w-52 rounded-xl bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
        </div>
      </div>
    </div>
  );
}

// Trang quản lý bật và tắt xác thực 2 bước (TOTP) cho tài khoản đang đăng nhập
export default function SecurityPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  // Chuyển hướng sang trang đăng nhập nếu người dùng chưa có phiên
  useEffect(() => {
    if (!authLoading && !user) {
      router.replace('/login?redirect=/security');
    }
  }, [authLoading, user, router]);

  // Hiển thị skeleton trong lúc kiểm tra phiên người dùng
  if (authLoading || !user) {
    return <SecuritySkeleton />;
  }

  return (
    <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="mb-6 flex items-center justify-between gap-4">
        <Link
          href={user.role === 'admin' ? '/admin' : '/profile?tab=security'}
          className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Quay lại {user.role === 'admin' ? 'Trang quản trị' : 'Tài khoản của tôi'}
        </Link>
      </div>

      <TwoFactorSettings />
    </div>
  );
}
