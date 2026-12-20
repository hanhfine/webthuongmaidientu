'use client';

// Trang Trung tâm tài khoản (/profile) bố cục 2 cột cố định kích thước, chuyển tab mượt bằng framer-motion
import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  User,
  Mail,
  Phone,
  Lock,
  Eye,
  EyeOff,
  ShieldCheck,
  ShieldOff,
  Package,
  LayoutDashboard,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  Calendar,
  LogOut,
  Save,
  Loader2,
  MapPin,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import TwoFactorSettings from '@/components/security/TwoFactorSettings';
import AddressBookSettings from '@/components/profile/AddressBookSettings';
import api from '@/lib/api';

const PHONE_REGEX = /^(?:0|\+?84)[0-9]{9}$/;
const VALID_TABS = ['info', 'addresses', 'password', 'security'];

// Chuẩn hóa giá trị tab từ query string
function parseTabParam(rawTab) {
  if (rawTab && VALID_TABS.includes(rawTab)) {
    return rawTab;
  }
  return 'info';
}

// Định dạng ngày tham gia theo chuẩn tiếng Việt
function formatJoinDate(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

// Khung xương tải trang 2 cột khớp tỷ lệ thực tế để tránh nháy trắng khi tải phiên
function ProfileSkeleton() {
  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10" aria-busy="true" aria-label="Đang tải thông tin tài khoản">
      <div className="h-4 w-44 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse mb-6" />

      <div className="grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-6 lg:gap-8 items-start">
        {/* Skeleton sidebar trái */}
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 rounded-2xl overflow-hidden">
          <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 space-y-3.5">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-neutral-200/80 dark:bg-neutral-800 animate-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-3/4 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
                <div className="h-3 w-full rounded-md bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-5 w-20 rounded-full bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
              <div className="h-4 w-24 rounded-md bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
            </div>
          </div>
          <div className="p-3 space-y-2">
            <div className="h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
            <div className="h-10 rounded-xl bg-neutral-100/70 dark:bg-neutral-800/60 animate-pulse" />
            <div className="h-10 rounded-xl bg-neutral-100/70 dark:bg-neutral-800/60 animate-pulse" />
            <div className="h-10 rounded-xl bg-neutral-100/70 dark:bg-neutral-800/60 animate-pulse" />
          </div>
        </div>

        {/* Skeleton nội dung chính phải */}
        <div className="w-full min-w-0 bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 rounded-2xl overflow-hidden lg:min-h-[580px] flex flex-col">
          <div className="px-6 sm:px-8 py-6 border-b border-neutral-100 dark:border-neutral-800 space-y-2">
            <div className="h-6 w-48 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
            <div className="h-4 w-80 max-w-full rounded-md bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
          </div>
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800 flex-1">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-3 md:gap-6 items-center">
                <div className="space-y-1.5">
                  <div className="h-4 w-28 rounded-md bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
                  <div className="h-3 w-40 rounded-md bg-neutral-100 dark:bg-neutral-800/70 animate-pulse" />
                </div>
                <div className="h-10 max-w-md w-full rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
              </div>
            ))}
          </div>
          <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800">
            <div className="h-10 w-36 rounded-xl bg-neutral-200/80 dark:bg-neutral-800 animate-pulse" />
          </div>
        </div>
      </div>
    </div>
  );
}

// Nội dung chính của trang hồ sơ cá nhân theo mô hình Account Center 2 cột
function ProfilePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isAdmin, loading: authLoading, refreshUser, logout } = useAuth();
  const toast = useToast();
  const shouldReduceMotion = useReducedMotion();

  // Tab đang hiển thị trong vùng nội dung chính: 'info' | 'password' | 'security'
  const [activeTab, setActiveTab] = useState(() => parseTabParam(searchParams.get('tab')));
  const [loggingOut, setLoggingOut] = useState(false);

  // State cho biểu mẫu thông tin cá nhân
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  // State cho biểu mẫu đổi mật khẩu
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  // Đồng bộ tab nếu query string ?tab=... thay đổi (ví dụ nút Back/Forward của trình duyệt)
  useEffect(() => {
    const queryTab = searchParams.get('tab');
    if (queryTab) {
      setActiveTab(parseTabParam(queryTab));
    }
  }, [searchParams]);

  // Tài khoản quản trị không dùng sổ địa chỉ giao hàng
  useEffect(() => {
    if (!authLoading && isAdmin && activeTab === 'addresses') {
      setActiveTab('info');
    }
  }, [authLoading, isAdmin, activeTab]);

  // Chuyển hướng sang trang đăng nhập nếu người dùng chưa có phiên
  useEffect(() => {
    if (!authLoading && !user) {
      router.replace('/login?redirect=/profile');
    }
  }, [authLoading, user, router]);

  // Đồng bộ dữ liệu hồ sơ vào biểu mẫu mỗi khi thông tin user thay đổi
  useEffect(() => {
    if (user) {
      setFullName(user.fullName || '');
      setPhone(user.phone || '');
    }
  }, [user]);

  const initialFullName = (user?.fullName || '').trim();
  const initialPhone = (user?.phone || '').trim();
  const trimmedFullName = fullName.trim();
  const trimmedPhone = phone.trim();

  const isFullNameChanged = trimmedFullName !== initialFullName;
  const isPhoneChanged = trimmedPhone !== initialPhone;
  const hasProfileChanges = isFullNameChanged || isPhoneChanged;

  // Chuyển tab, đồng bộ URL không cuộn trang và xóa thông báo cũ
  const handleSelectTab = (tab) => {
    setActiveTab(tab);
    setProfileError('');
    setProfileSuccess('');
    setPasswordError('');
    setPasswordSuccess('');
    if (typeof window !== 'undefined') {
      const nextUrl = tab === 'info' ? '/profile' : `/profile?tab=${tab}`;
      window.history.replaceState(null, '', nextUrl);
    }
  };

  // Khôi phục biểu mẫu thông tin cá nhân về dữ liệu hiện tại
  const handleResetProfile = () => {
    setFullName(user?.fullName || '');
    setPhone(user?.phone || '');
    setProfileError('');
    setProfileSuccess('');
  };

  // Đăng xuất phiên hiện tại kèm trạng thái chờ và quay về trang chủ
  const handleLogout = async () => {
    try {
      setLoggingOut(true);
      await logout();
      router.push('/');
    } finally {
      setLoggingOut(false);
    }
  };

  // Gửi yêu cầu cập nhật họ tên và/hoặc số điện thoại lên PATCH /api/auth/me
  const handleUpdateProfile = async (e) => {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');

    if (!hasProfileChanges) {
      return;
    }

    if (!trimmedFullName) {
      setProfileError('Họ tên không được để trống');
      return;
    }
    if (trimmedFullName.length > 100) {
      setProfileError('Họ tên tối đa 100 ký tự');
      return;
    }
    if (trimmedPhone && !PHONE_REGEX.test(trimmedPhone)) {
      setProfileError('Số điện thoại không hợp lệ (ví dụ: 0912345678 hoặc +84912345678)');
      return;
    }

    // Chỉ gửi trường có thay đổi; xóa SĐT bằng null
    const payload = {};
    if (isFullNameChanged) {
      payload.fullName = trimmedFullName;
    }
    if (isPhoneChanged) {
      payload.phone = trimmedPhone === '' ? null : trimmedPhone;
    }

    try {
      setSavingProfile(true);
      await api.patch('/api/auth/me', payload);
      await refreshUser();
      setProfileSuccess('Đã cập nhật thông tin cá nhân thành công.');
      toast.success('Đã cập nhật thông tin cá nhân!');
    } catch (err) {
      if (err?.status === 401) {
        await refreshUser();
        toast.error('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại');
        router.replace('/login?redirect=/profile');
        return;
      }
      setProfileError(err?.message || 'Không thể cập nhật thông tin cá nhân');
    } finally {
      setSavingProfile(false);
    }
  };

  // Gửi yêu cầu đổi mật khẩu hoặc đặt mật khẩu lần đầu cho tài khoản tạo qua Google
  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess('');

    const requiresCurrent = user?.hasPassword !== false;
    if (requiresCurrent && !currentPassword) {
      setPasswordError('Vui lòng nhập mật khẩu hiện tại');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('Mật khẩu mới phải có ít nhất 8 ký tự');
      return;
    }
    if (requiresCurrent && newPassword === currentPassword) {
      setPasswordError('Mật khẩu mới phải khác mật khẩu hiện tại');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Xác nhận mật khẩu mới không trùng khớp');
      return;
    }

    try {
      setChangingPassword(true);
      const data = requiresCurrent
        ? await api.post('/api/auth/change-password', {
            currentPassword,
            newPassword,
          })
        : await api.post('/api/auth/set-password', {
            newPassword,
          });
      if (!requiresCurrent) {
        await refreshUser();
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      const msg = data?.message || (requiresCurrent ? 'Đổi mật khẩu thành công' : 'Đặt mật khẩu thành công');
      setPasswordSuccess(`${msg}. Các phiên đăng nhập trên thiết bị khác đã được thu hồi.`);
      toast.success(msg);
    } catch (err) {
      if (err?.code === 'PASSWORD_CHANGED' || (err?.status === 401 && err?.code === 'UNAUTHENTICATED')) {
        await refreshUser();
        toast.error(err?.message || 'Phiên đăng nhập không còn hiệu lực, vui lòng đăng nhập lại');
        router.replace('/login?redirect=/profile');
        return;
      }
      setPasswordError(err?.message || 'Không thể cập nhật mật khẩu');
    } finally {
      setChangingPassword(false);
    }
  };

  // Xóa trắng các ô đang gõ dở trong form đổi/đặt mật khẩu
  const handleResetPasswordForm = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setPasswordError('');
    setPasswordSuccess('');
  };

  if (authLoading || !user) {
    return <ProfileSkeleton />;
  }

  const avatarInitial = (user.fullName || user.email || 'U').trim().charAt(0).toUpperCase();
  const tabTransition = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.18, ease: [0.22, 1, 0.36, 1] };

  const hasPassword = user.hasPassword !== false;
  const hasPasswordInput = Boolean(currentPassword || newPassword || confirmPassword);
  const addressCount = Array.isArray(user?.addresses) ? user.addresses.length : 0;
  const sidebarTabs = [
    { id: 'info', label: 'Thông tin cá nhân', icon: User },
    ...(!isAdmin
      ? [{ id: 'addresses', label: 'Sổ địa chỉ', icon: MapPin, isAddress: true }]
      : []),
    { id: 'password', label: hasPassword ? 'Đổi mật khẩu' : 'Đặt mật khẩu', icon: Lock },
    { id: 'security', label: 'Bảo mật 2FA', icon: ShieldCheck, isSecurity: true },
  ];

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
      {/* Thanh điều hướng breadcrumb gọn */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-neutral-500 mb-6">
        <Link
          href={isAdmin ? '/admin' : '/'}
          className="hover:text-neutral-900 dark:hover:text-white transition-colors"
        >
          {isAdmin ? 'Trang quản trị' : 'Trang chủ'}
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-neutral-400" aria-hidden="true" />
        <span className="font-medium text-neutral-900 dark:text-white">Tài khoản của tôi</span>
      </nav>

      {/* Bố cục 2 cột cố định độ rộng: Sidebar trái + Nội dung phải */}
      <div className="w-full grid grid-cols-1 lg:grid-cols-[270px_minmax(0,1fr)] gap-6 lg:gap-8 items-start">
        {/* Cột trái: Sidebar tài khoản */}
        <aside className="w-full bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 rounded-2xl overflow-hidden lg:sticky lg:top-24">
          {/* Tóm tắt tài khoản ở đầu sidebar */}
          <div className="p-5 border-b border-neutral-100 dark:border-neutral-800">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-full bg-blue-50 dark:bg-blue-950/50 border border-blue-100 dark:border-blue-900 text-brand-blue flex items-center justify-center text-lg font-bold shrink-0">
                {avatarInitial}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-neutral-900 dark:text-white truncate">
                  {user.fullName || 'Khách hàng'}
                </p>
                <p className="text-xs text-neutral-500 truncate mt-0.5" translate="no">
                  {user.email}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-3.5">
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                  isAdmin
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800'
                    : 'bg-neutral-100 text-neutral-700 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700'
                }`}
              >
                {isAdmin ? 'Quản trị viên' : 'Khách hàng'}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500 tabular-nums">
                <Calendar className="w-3 h-3" aria-hidden="true" />
                {formatJoinDate(user.createdAt)}
              </span>
            </div>
          </div>

          {/* Menu điều hướng: tab ngang trên mobile, danh sách dọc với nền active trượt trên desktop */}
          <nav
            aria-label="Điều hướng tài khoản"
            className="p-2 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible scrollbar-clean"
          >
            {sidebarTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleSelectTab(tab.id)}
                  className={`relative flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm transition-colors whitespace-nowrap cursor-pointer shrink-0 lg:w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40 ${
                    isActive
                      ? 'text-brand-blue font-semibold'
                      : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100/80 dark:hover:bg-neutral-800/70 font-medium'
                  }`}
                >
                  {/* Nền active trượt lò xo mượt khi đổi tab */}
                  {isActive && (
                    <motion.span
                      layoutId="profileSidebarActivePill"
                      transition={
                        shouldReduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 420, damping: 32 }
                      }
                      className="absolute inset-0 rounded-xl bg-blue-50 dark:bg-blue-950/40"
                      aria-hidden="true"
                    />
                  )}

                  <span className="relative z-10 flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {tab.label}
                  </span>

                  {tab.isSecurity ? (
                    <span
                      className={`relative z-10 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        user.twoFactorEnabled
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400'
                      }`}
                    >
                      {user.twoFactorEnabled ? 'Đã bật' : 'Chưa bật'}
                    </span>
                  ) : tab.isAddress ? (
                    <span className="relative z-10 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300 tabular-nums">
                      {addressCount}/5
                    </span>
                  ) : (
                    <ChevronRight
                      className={`relative z-10 w-4 h-4 hidden lg:block transition-opacity ${
                        isActive ? 'opacity-80' : 'opacity-40'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}

            <div className="hidden lg:block my-1.5 border-t border-neutral-100 dark:border-neutral-800" />

            {isAdmin ? (
              <Link
                href="/admin"
                className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors whitespace-nowrap shrink-0 lg:w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <span className="flex items-center gap-2.5">
                  <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Trang quản trị
                </span>
                <ChevronRight className="w-4 h-4 hidden lg:block opacity-50" aria-hidden="true" />
              </Link>
            ) : (
              <Link
                href="/orders"
                className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 lg:w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
              >
                <span className="flex items-center gap-2.5">
                  <Package className="w-4 h-4 shrink-0 text-neutral-500" aria-hidden="true" />
                  Đơn hàng của tôi
                </span>
                <ChevronRight className="w-4 h-4 hidden lg:block opacity-50" aria-hidden="true" />
              </Link>
            )}

            <div className="hidden lg:block my-1.5 border-t border-neutral-100 dark:border-neutral-800" />

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="hidden lg:flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors w-full text-left cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
            >
              {loggingOut ? (
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              {loggingOut ? 'Đang đăng xuất…' : 'Đăng xuất'}
            </button>
          </nav>
        </aside>

        {/* Cột phải: Nội dung chính với chiều rộng và chiều cao tối thiểu cố định chống giật khung */}
        <section className="w-full min-w-0 bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 rounded-2xl overflow-hidden lg:min-h-[580px] flex flex-col">
          <AnimatePresence mode="wait" initial={false}>
            {activeTab === 'info' ? (
              <motion.div
                key="tab-info"
                initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
                transition={tabTransition}
                className="flex-1 flex flex-col"
              >
                {/* Tiêu đề mục Thông tin cá nhân */}
                <div className="px-6 sm:px-8 py-6 border-b border-neutral-100 dark:border-neutral-800">
                  <h1 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-white text-balance">
                    Thông tin cá nhân
                  </h1>
                  <p className="text-xs sm:text-sm text-neutral-500 mt-1">
                    Quản lý thông tin liên hệ hiển thị trên tài khoản TechStore của bạn.
                  </p>
                </div>

                <form onSubmit={handleUpdateProfile} className="flex-1 flex flex-col">
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800 flex-1">
                    {(profileError || profileSuccess) && (
                      <div className="px-6 sm:px-8 pt-6 pb-2 border-b-0" aria-live="polite">
                        {profileError && (
                          <div role="alert" className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5">
                            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{profileError}</span>
                          </div>
                        )}
                        {profileSuccess && (
                          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-200 text-xs flex items-center gap-2.5">
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{profileSuccess}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Hàng 1: Email đăng nhập */}
                    <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-start">
                      <div>
                        <label htmlFor="profile-email" className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                          Email đăng nhập
                        </label>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Dùng để định danh tài khoản, không thể thay đổi.
                        </p>
                      </div>
                      <div className="space-y-2 max-w-md">
                        <div className="relative">
                          <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                          <input
                            id="profile-email"
                            name="email"
                            type="email"
                            spellCheck={false}
                            value={user.email || ''}
                            disabled
                            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800/70 border border-neutral-200 dark:border-neutral-700 text-sm text-neutral-500 dark:text-neutral-400 cursor-not-allowed"
                          />
                        </div>
                        {user.googleLinked && (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-brand-blue border border-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Đã liên kết tài khoản Google
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Hàng 2: Họ và tên */}
                    <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-start">
                      <div>
                        <label htmlFor="profile-fullname" className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                          Họ và tên <span className="text-rose-500">*</span>
                        </label>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Hiển thị trên thanh tài khoản và đơn hàng (tối đa 100 ký tự).
                        </p>
                      </div>
                      <div className="max-w-md">
                        <input
                          id="profile-fullname"
                          name="fullName"
                          type="text"
                          autoComplete="name"
                          required
                          maxLength={100}
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            setProfileError('');
                            setProfileSuccess('');
                          }}
                          placeholder="Nhập họ và tên…"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                        />
                      </div>
                    </div>

                    {/* Hàng 3: Số điện thoại */}
                    <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-start">
                      <div>
                        <label htmlFor="profile-phone" className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                          Số điện thoại
                        </label>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Định dạng Việt Nam (0… hoặc +84…). Xóa trống nếu muốn gỡ số.
                        </p>
                      </div>
                      <div className="relative max-w-md">
                        <Phone className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                          id="profile-phone"
                          name="phone"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          value={phone}
                          onChange={(e) => {
                            setPhone(e.target.value);
                            setProfileError('');
                            setProfileSuccess('');
                          }}
                          placeholder="0912345678…"
                          className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                        />
                      </div>
                    </div>

                    {/* Hàng 4: Trạng thái bảo mật 2FA */}
                    <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-center">
                      <div>
                        <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                          Xác thực 2 bước (2FA)
                        </p>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Bảo vệ tài khoản bằng Google Authenticator.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 max-w-md">
                        <span
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                            user.twoFactorEnabled
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800'
                              : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800'
                          }`}
                        >
                          {user.twoFactorEnabled ? (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              Đang bật 2FA
                            </>
                          ) : (
                            <>
                              <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
                              Chưa bật 2FA
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSelectTab('security')}
                          className="text-xs font-semibold text-brand-blue hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40 rounded"
                        >
                          {user.twoFactorEnabled ? 'Quản lý 2FA' : 'Thiết lập ngay'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Thanh hành động lưu / hủy neo đáy */}
                  <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      disabled={savingProfile || !hasProfileChanges}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
                    >
                      {savingProfile ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Save className="w-4 h-4" aria-hidden="true" />
                      )}
                      {savingProfile ? 'Đang lưu…' : 'Lưu thay đổi'}
                    </button>
                    {hasProfileChanges && (
                      <button
                        type="button"
                        onClick={handleResetProfile}
                        disabled={savingProfile}
                        className="px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                      >
                        Hủy thay đổi
                      </button>
                    )}
                  </div>
                </form>
              </motion.div>
            ) : activeTab === 'addresses' && !isAdmin ? (
              <motion.div
                key="tab-addresses"
                initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
                transition={tabTransition}
                className="flex-1 flex flex-col"
              >
                <AddressBookSettings />
              </motion.div>
            ) : activeTab === 'password' ? (
              <motion.div
                key="tab-password"
                initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
                transition={tabTransition}
                className="flex-1 flex flex-col"
              >
                {/* Tiêu đề mục Đổi hoặc Đặt mật khẩu lần đầu */}
                <div className="px-6 sm:px-8 py-6 border-b border-neutral-100 dark:border-neutral-800">
                  <h1 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-white text-balance">
                    {hasPassword ? 'Đổi mật khẩu' : 'Đặt mật khẩu đăng nhập'}
                  </h1>
                  <p className="text-xs sm:text-sm text-neutral-500 mt-1">
                    {hasPassword
                      ? 'Sau khi đổi mật khẩu, tất cả phiên đăng nhập cũ trên các thiết bị khác sẽ tự động bị đăng xuất.'
                      : 'Tài khoản này được tạo bằng Google. Bạn có thể đặt thêm mật khẩu để đăng nhập trực tiếp bằng email.'}
                  </p>
                </div>

                <form onSubmit={handleChangePassword} className="flex-1 flex flex-col">
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800 flex-1">
                    {(passwordError || passwordSuccess) && (
                      <div className="px-6 sm:px-8 pt-6 pb-2 border-b-0" aria-live="polite">
                        {passwordError && (
                          <div role="alert" className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5">
                            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{passwordError}</span>
                          </div>
                        )}
                        {passwordSuccess && (
                          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-200 text-xs flex items-center gap-2.5">
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{passwordSuccess}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Hàng 1: Mật khẩu hiện tại (chỉ hiển thị nếu tài khoản đã có mật khẩu) */}
                    {hasPassword && (
                      <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-start">
                        <div>
                          <label htmlFor="profile-current-password" className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                            Mật khẩu hiện tại <span className="text-rose-500">*</span>
                          </label>
                          <p className="text-xs text-neutral-500 mt-0.5">
                            Xác nhận quyền sở hữu trước khi đặt mật khẩu mới.
                          </p>
                        </div>
                        <div className="relative max-w-md">
                          <input
                            id="profile-current-password"
                            name="currentPassword"
                            type={showCurrentPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            required
                            value={currentPassword}
                            onChange={(e) => {
                              setCurrentPassword(e.target.value);
                              setPasswordError('');
                              setPasswordSuccess('');
                            }}
                            placeholder="Nhập mật khẩu hiện tại…"
                            className="w-full px-3.5 py-2.5 pr-11 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                          />
                          <button
                            type="button"
                            onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                            aria-label={showCurrentPassword ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
                            className="absolute right-1 inset-y-0 my-auto w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
                          >
                            {showCurrentPassword ? (
                              <EyeOff className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <Eye className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Hàng 2: Mật khẩu mới */}
                    <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-start">
                      <div>
                        <label htmlFor="profile-new-password" className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                          Mật khẩu mới <span className="text-rose-500">*</span>
                        </label>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Tối thiểu 8 ký tự và khác mật khẩu hiện tại.
                        </p>
                      </div>
                      <div className="relative max-w-md">
                        <input
                          id="profile-new-password"
                          name="newPassword"
                          type={showNewPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={newPassword}
                          onChange={(e) => {
                            setNewPassword(e.target.value);
                            setPasswordError('');
                            setPasswordSuccess('');
                          }}
                          placeholder="Nhập mật khẩu mới…"
                          className="w-full px-3.5 py-2.5 pr-11 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          aria-label={showNewPassword ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                          className="absolute right-1 inset-y-0 my-auto w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
                        >
                          {showNewPassword ? (
                            <EyeOff className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <Eye className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Hàng 3: Xác nhận mật khẩu mới */}
                    <div className="px-6 sm:px-8 py-5 grid grid-cols-1 md:grid-cols-[200px_minmax(0,1fr)] gap-2 md:gap-6 items-start">
                      <div>
                        <label htmlFor="profile-confirm-password" className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                          Xác nhận mật khẩu <span className="text-rose-500">*</span>
                        </label>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          Nhập lại chính xác mật khẩu mới vừa chọn.
                        </p>
                      </div>
                      <div className="relative max-w-md">
                        <input
                          id="profile-confirm-password"
                          name="confirmPassword"
                          type={showConfirmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={confirmPassword}
                          onChange={(e) => {
                            setConfirmPassword(e.target.value);
                            setPasswordError('');
                            setPasswordSuccess('');
                          }}
                          placeholder="Nhập lại mật khẩu mới…"
                          className="w-full px-3.5 py-2.5 pr-11 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                          aria-label={showConfirmPassword ? 'Ẩn xác nhận mật khẩu' : 'Hiện xác nhận mật khẩu'}
                          className="absolute right-1 inset-y-0 my-auto w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
                        >
                          {showConfirmPassword ? (
                            <EyeOff className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <Eye className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Thanh hành động đổi/đặt mật khẩu neo đáy kèm nút Hủy khi đang gõ dở */}
                  <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="submit"
                        disabled={changingPassword}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-900 dark:bg-white hover:opacity-90 text-white dark:text-neutral-900 text-sm font-semibold transition-opacity disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-500/40"
                      >
                        {changingPassword ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Lock className="w-4 h-4" aria-hidden="true" />
                        )}
                        {changingPassword
                          ? 'Đang lưu…'
                          : hasPassword
                            ? 'Cập nhật mật khẩu'
                            : 'Đặt mật khẩu'}
                      </button>
                      {hasPasswordInput && (
                        <button
                          type="button"
                          onClick={handleResetPasswordForm}
                          disabled={changingPassword}
                          className="px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                        >
                          Hủy
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectTab('security')}
                      className="text-xs font-medium text-neutral-500 hover:text-brand-blue transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40 rounded"
                    >
                      Muốn bảo mật hơn? Thiết lập 2FA
                    </button>
                  </div>
                </form>
              </motion.div>
            ) : (
              <motion.div
                key="tab-security"
                initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
                transition={tabTransition}
                className="flex-1 flex flex-col"
              >
                <TwoFactorSettings embedded />
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>
    </div>
  );
}

// Bọc trong Suspense để tương thích prerender với useSearchParams của Next.js 15
export default function ProfilePage() {
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <ProfilePageContent />
    </Suspense>
  );
}
