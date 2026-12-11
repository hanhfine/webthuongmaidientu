'use client';

// Trang cài đặt bảo mật xác thực 2 bước (2FA - Google Authenticator)
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck, ShieldOff, KeyRound, Copy, Check, AlertCircle, ArrowLeft } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import api from '@/lib/api';

// Trang quản lý bật và tắt xác thực 2 bước (TOTP) cho tài khoản đang đăng nhập
export default function SecurityPage() {
  const router = useRouter();
  const { user, loading: authLoading, refreshUser } = useAuth();
  const toast = useToast();

  const [setupData, setSetupData] = useState(null);
  const [setupCode, setSetupCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [error, setError] = useState('');

  // Chuyển hướng sang trang đăng nhập nếu người dùng chưa có phiên
  useEffect(() => {
    if (!authLoading && !user) {
      router.replace('/login?redirect=/security');
    }
  }, [authLoading, user, router]);

  // Gọi API khởi tạo khóa bí mật 2FA tạm thời
  const handleStartSetup = async () => {
    setError('');
    try {
      setSubmitting(true);
      const data = await api.post('/api/auth/2fa/setup');
      setSetupData(data);
      setSetupCode('');
      toast.info('Đã tạo khóa 2FA, hãy thêm vào Google Authenticator');
    } catch (err) {
      setError(err.message || 'Không thể khởi tạo 2FA');
    } finally {
      setSubmitting(false);
    }
  };

  // Sao chép khóa bí mật TOTP vào clipboard
  const handleCopySecret = async () => {
    if (!setupData?.secret) return;
    try {
      await navigator.clipboard.writeText(setupData.secret);
      setCopiedSecret(true);
      toast.success('Đã sao chép khóa bí mật');
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      toast.error('Không thể tự sao chép, vui lòng bôi đen và copy thủ công');
    }
  };

  // Gửi mã 6 số đầu tiên để kích hoạt 2FA cho tài khoản
  const handleConfirmSetup = async (e) => {
    e.preventDefault();
    setError('');

    const cleanedCode = setupCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanedCode)) {
      setError('Vui lòng nhập đủ 6 chữ số từ Google Authenticator');
      return;
    }

    try {
      setSubmitting(true);
      await api.post('/api/auth/2fa/verify-setup', { code: cleanedCode });
      await refreshUser();
      setSetupData(null);
      setSetupCode('');
      toast.success('Đã bật xác thực 2 bước (2FA) thành công!');
    } catch (err) {
      setError(err.message || 'Mã xác thực 2FA không đúng');
    } finally {
      setSubmitting(false);
    }
  };

  // Gửi mật khẩu và mã OTP hiện tại để tắt 2FA
  const handleDisableTwoFactor = async (e) => {
    e.preventDefault();
    setError('');

    const cleanedCode = disableCode.replace(/\s+/g, '');
    if (!disablePassword) {
      setError('Vui lòng nhập mật khẩu hiện tại');
      return;
    }
    if (!/^\d{6}$/.test(cleanedCode)) {
      setError('Vui lòng nhập đủ 6 chữ số từ Google Authenticator');
      return;
    }

    try {
      setSubmitting(true);
      await api.post('/api/auth/2fa/disable', {
        password: disablePassword,
        code: cleanedCode,
      });
      await refreshUser();
      setDisablePassword('');
      setDisableCode('');
      toast.success('Đã tắt xác thực 2 bước (2FA)');
    } catch (err) {
      setError(err.message || 'Không thể tắt 2FA');
    } finally {
      setSubmitting(false);
    }
  };

  // Hiển thị trạng thái đang tải phiên người dùng
  if (authLoading || !user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-neutral-300 border-t-brand-blue rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="mb-6">
        <Link
          href={user.role === 'admin' ? '/admin' : '/'}
          className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Quay lại {user.role === 'admin' ? 'Trang quản trị' : 'Trang chủ'}
        </Link>
      </div>

      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-3xl p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-brand-blue flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-neutral-900 dark:text-white">
                Bảo mật 2 bước (2FA)
              </h1>
              <p className="text-xs sm:text-sm text-neutral-500 mt-1">
                Bảo vệ tài khoản <span className="font-semibold text-neutral-800 dark:text-neutral-200">{user.email}</span> bằng mã 6 số Google Authenticator (TOTP).
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold shrink-0 w-fit ${
              user.twoFactorEnabled
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800'
                : 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800'
            }`}
          >
            {user.twoFactorEnabled ? (
              <>
                <ShieldCheck className="w-3.5 h-3.5" />
                Đang bật 2FA
              </>
            ) : (
              <>
                <ShieldOff className="w-3.5 h-3.5" />
                Chưa bật 2FA
              </>
            )}
          </span>
        </div>

        {error && (
          <div className="mt-6 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!user.twoFactorEnabled ? (
          <div className="mt-6 space-y-6">
            {!setupData ? (
              <div className="space-y-4">
                <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  Khi bật 2FA, mỗi lần đăng nhập bạn sẽ cần nhập thêm mã 6 chữ số thay đổi mỗi 30 giây từ ứng dụng <strong>Google Authenticator</strong> (hoặc Microsoft Authenticator / Authy).
                </p>
                <button
                  type="button"
                  onClick={handleStartSetup}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  {submitting ? 'Đang tạo khóa...' : 'Bắt đầu thiết lập 2FA'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleConfirmSetup} className="space-y-6">
                <div className="p-5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 space-y-4">
                  <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                    Bước 1: Thêm khóa vào ứng dụng Google Authenticator
                  </h2>
                  <ol className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1.5 list-decimal list-inside">
                    <li>Mở ứng dụng <strong>Google Authenticator</strong> trên điện thoại.</li>
                    <li>Bấm dấu <strong>+</strong> → chọn <strong>Nhập khóa thiết lập (Enter a setup key)</strong>.</li>
                    <li>Tên tài khoản: <strong>TechStore ({setupData.accountName})</strong>, loại khóa: <strong>Theo thời gian (Time-based)</strong>.</li>
                    <li>Dán khóa bí mật dưới đây vào ô <strong>Khóa của bạn (Your key)</strong>:</li>
                  </ol>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <code className="flex-1 px-4 py-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 font-mono text-sm font-bold tracking-wider text-neutral-900 dark:text-white break-all">
                      {setupData.secret}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopySecret}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                    >
                      {copiedSecret ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copiedSecret ? 'Đã sao chép' : 'Sao chép khóa'}
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  <label htmlFor="setup-otp-code" className="block text-sm font-bold text-neutral-900 dark:text-white">
                    Bước 2: Nhập mã 6 số hiện trên Google Authenticator để xác nhận
                  </label>
                  <input
                    id="setup-otp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={setupCode}
                    onChange={(e) => setSetupCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full sm:w-64 px-4 py-3 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-center text-lg tracking-[0.4em] font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-brand-blue focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-3 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Đang xác nhận...' : 'Xác nhận bật 2FA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSetupData(null);
                      setSetupCode('');
                      setError('');
                    }}
                    className="px-4 py-3 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 text-sm font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <form onSubmit={handleDisableTwoFactor} className="mt-6 space-y-5">
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
              Tài khoản của bạn đang được bảo vệ bởi xác thực 2 bước (2FA). Để tắt 2FA, vui lòng xác nhận mật khẩu hiện tại và mã 6 số trên Google Authenticator.
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="disable-password" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Mật khẩu hiện tại
                </label>
                <input
                  id="disable-password"
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="Nhập mật khẩu của bạn"
                  className="w-full px-4 py-3 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus:outline-none focus:border-brand-blue"
                />
              </div>

              <div>
                <label htmlFor="disable-otp-code" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Mã 6 số Google Authenticator
                </label>
                <input
                  id="disable-otp-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-3 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-center text-base tracking-[0.35em] font-mono text-neutral-900 dark:text-white focus:outline-none focus:border-brand-blue"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Đang xử lý...' : 'Tắt xác thực 2 bước (2FA)'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
