'use client';

// Trang đăng nhập hỗ trợ Email + Mật khẩu, Google OAuth 2.0 và xác thực 2 bước (Authenticator / Mã dự phòng)
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Eye,
  EyeOff,
  AlertCircle,
  Check,
  ShieldCheck,
  ArrowLeft,
  HelpCircle,
  Loader2,
  KeyRound,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import api from '@/lib/api';
import OtpSixDigitInput from '@/components/security/OtpSixDigitInput';

const REMEMBERED_EMAIL_KEY = 'techstore_remembered_email';
const RECOVERY_CLEAN_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/;

const OAUTH_ERROR_MESSAGES = {
  cancelled: 'Bạn đã hủy bước đăng nhập bằng Google.',
  invalid_state: 'Phiên đăng nhập Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.',
  email_unverified: 'Tài khoản Google này chưa xác minh email nên không thể đăng nhập.',
  account_locked: 'Tài khoản của bạn hiện đang bị khóa. Vui lòng liên hệ bộ phận hỗ trợ.',
  account_conflict: 'Email này đã được liên kết với một tài khoản Google khác.',
  not_configured: 'Đăng nhập Google chưa được cấu hình (cần điền GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong backend/.env).',
  failed: 'Không thể hoàn tất đăng nhập bằng Google. Vui lòng thử lại.',
};

// Chuẩn hóa chuỗi mã dự phòng 10 ký tự trước khi kiểm tra hợp lệ
function normalizeRecoveryInput(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

export default function LoginPage() {
  const router = useRouter();
  const { login, verifyTwoFactorLogin } = useAuth();
  const toast = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleRedirecting, setGoogleRedirecting] = useState(false);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(null);
  const [showGoogleSetupHint, setShowGoogleSetupHint] = useState(false);
  const [error, setError] = useState('');
  const [redirectPath, setRedirectPath] = useState(null);
  const [showFindIdHelp, setShowFindIdHelp] = useState(false);

  // Trạng thái bước xác thực 2FA khi tài khoản đã bật TOTP (hỗ trợ cả OTP 6 số lẫn mã dự phòng)
  const [twoFactorToken, setTwoFactorToken] = useState('');
  const [twoFactorMode, setTwoFactorMode] = useState('totp');
  const [twoFactorLoadingPending, setTwoFactorLoadingPending] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [otpErrorNonce, setOtpErrorNonce] = useState(0);

  // Nạp cấu hình công khai, email ghi nhớ, lỗi OAuth hoặc phiên 2FA đang chờ từ Google callback
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const rawRedirect = params.get('redirect');
    const safeRedirect =
      rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
        ? rawRedirect
        : null;
    if (safeRedirect) {
      setRedirectPath(safeRedirect);
    }

    // Khôi phục email đã ghi nhớ từ localStorage
    try {
      const savedEmail = window.localStorage.getItem(REMEMBERED_EMAIL_KEY);
      if (savedEmail) {
        setEmail(savedEmail);
        setRememberMe(true);
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn localStorage
    }

    // Đọc trạng thái cấu hình Google OAuth từ backend
    api
      .get('/api/config')
      .then((cfg) => {
        if (active) {
          setGoogleOAuthEnabled(Boolean(cfg?.googleOAuthEnabled));
        }
      })
      .catch(() => {
        if (active) {
          setGoogleOAuthEnabled(false);
        }
      });

    // Hiển thị lỗi quay về từ Google OAuth nếu có
    const oauthError = params.get('oauthError');
    if (oauthError) {
      setError(OAUTH_ERROR_MESSAGES[oauthError] || OAUTH_ERROR_MESSAGES.failed);
      const nextUrl = safeRedirect ? `/login?redirect=${encodeURIComponent(safeRedirect)}` : '/login';
      window.history.replaceState(null, '', nextUrl);
    }

    // Nếu vừa hoàn tất Google OAuth cho tài khoản đã bật 2FA thì đọc phiên tạm từ cookie HttpOnly
    if (params.get('twoFactor') === 'google') {
      setTwoFactorLoadingPending(true);
      api
        .get('/api/auth/2fa/pending')
        .then((pending) => {
          if (!active) return;
          if (pending?.tempToken) {
            setTwoFactorToken(pending.tempToken);
            if (pending.email) {
              setEmail(pending.email);
            }
            setTwoFactorMode('totp');
            setOtpCode('');
            setRecoveryCode('');
            toast.info('Vui lòng nhập mã 6 số từ Google Authenticator để hoàn tất đăng nhập');
          }
        })
        .catch((err) => {
          if (active) {
            setError(err.message || 'Phiên xác thực 2FA đã hết hạn, vui lòng đăng nhập lại');
          }
        })
        .finally(() => {
          if (active) {
            setTwoFactorLoadingPending(false);
          }
        });
    }

    return () => {
      active = false;
    };
  }, [toast]);

  // Lưu hoặc xóa email ghi nhớ theo tùy chọn của người dùng
  const persistRememberedEmail = (emailValue) => {
    try {
      if (rememberMe && emailValue) {
        window.localStorage.setItem(REMEMBERED_EMAIL_KEY, emailValue);
      } else {
        window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn localStorage
    }
  };

  // Điều hướng sau khi đăng nhập hoàn tất
  const finishLoginRedirect = (loggedInUser) => {
    toast.success('Đăng nhập thành công!');
    const rawRedirect =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('redirect')
        : null;
    const safeRedirect =
      rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
        ? rawRedirect
        : redirectPath;
    router.push(loggedInUser?.role === 'admin' ? '/admin' : safeRedirect || '/');
  };

  // Xử lý bấm nút Đăng nhập bằng Google OAuth 2.0
  const handleGoogleLogin = () => {
    setError('');
    if (googleOAuthEnabled === false) {
      setShowGoogleSetupHint(true);
      toast.info('Cần cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong backend/.env');
      return;
    }

    setGoogleRedirecting(true);
    const target = redirectPath
      ? `/api/auth/google?redirect=${encodeURIComponent(redirectPath)}`
      : '/api/auth/google';
    window.location.assign(target);
  };

  // Xử lý đăng nhập bước 1 bằng email và mật khẩu
  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!email.trim()) {
      setError('Vui lòng nhập địa chỉ email');
      return;
    }
    if (!password) {
      setError('Vui lòng nhập mật khẩu');
      return;
    }

    try {
      setLoading(true);
      const trimmedEmail = email.trim();
      const result = await login(trimmedEmail, password, { website_url: honeypot });
      persistRememberedEmail(trimmedEmail);
      // Chuyển sang bước nhập mã 6 số Google Authenticator nếu tài khoản đã bật 2FA
      if (result?.requiresTwoFactor && result?.tempToken) {
        setTwoFactorToken(result.tempToken);
        setTwoFactorMode('totp');
        setOtpCode('');
        setRecoveryCode('');
        toast.info('Vui lòng nhập mã 6 số từ Google Authenticator');
        return;
      }
      finishLoginRedirect(result);
    } catch (err) {
      setError(err.message || 'Email hoặc mật khẩu không chính xác');
    } finally {
      setLoading(false);
    }
  };

  // Xử lý gửi mã 6 số Authenticator hoặc mã dự phòng ở bước đăng nhập thứ hai
  const handleVerifyTwoFactor = async (e) => {
    e.preventDefault();
    setError('');

    let payload;
    if (twoFactorMode === 'recovery') {
      const normalized = normalizeRecoveryInput(recoveryCode);
      if (!RECOVERY_CLEAN_REGEX.test(normalized)) {
        setError('Mã dự phòng phải gồm đúng 10 ký tự (ví dụ: ABCDE-23456)');
        return;
      }
      payload = { recoveryCode: recoveryCode.trim() };
    } else {
      const cleanedCode = otpCode.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanedCode)) {
        setError('Vui lòng nhập đủ 6 chữ số từ ứng dụng xác thực');
        setOtpErrorNonce((prev) => prev + 1);
        return;
      }
      payload = { code: cleanedCode };
    }

    try {
      setLoading(true);
      const loggedInUser = await verifyTwoFactorLogin(twoFactorToken, payload);
      finishLoginRedirect(loggedInUser);
    } catch (err) {
      setError(err.message || 'Mã xác thực 2FA không đúng hoặc đã hết hạn');
      if (twoFactorMode === 'totp') {
        setOtpErrorNonce((prev) => prev + 1);
      }
    } finally {
      setLoading(false);
    }
  };

  // Hủy phiên 2FA tạm (kể cả cookie sau Google callback) và quay lại bước nhập tài khoản
  const handleBackToCredentials = async () => {
    try {
      await api.post('/api/auth/2fa/cancel-login');
    } catch {
      // Bỏ qua lỗi mạng khi dọn cookie tạm
    }
    setTwoFactorToken('');
    setTwoFactorMode('totp');
    setOtpCode('');
    setRecoveryCode('');
    setError('');
    if (typeof window !== 'undefined') {
      const nextUrl = redirectPath
        ? `/login?redirect=${encodeURIComponent(redirectPath)}`
        : '/login';
      window.history.replaceState(null, '', nextUrl);
    }
  };

  const canSubmitTwoFactor =
    twoFactorMode === 'recovery'
      ? RECOVERY_CLEAN_REGEX.test(normalizeRecoveryInput(recoveryCode))
      : otpCode.length === 6;

  return (
    <div className="min-h-screen bg-[#0c0d0e] text-white flex flex-col justify-between py-8 px-4 sm:px-6">
      {/* Top Header */}
      <div className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <Link href="/" className="text-lg font-bold tracking-tight text-white hover:text-neutral-300 transition-colors">
          TechStore <span className="text-neutral-400 font-normal">Account</span>
        </Link>
      </div>

      {/* Centered Modal Card */}
      <div className="w-full max-w-md mx-auto my-8">
        <div className="bg-[#191a1d] border border-neutral-800 rounded-3xl p-8 sm:p-10 shadow-2xl">
          {/* Headline */}
          <div className="text-center mb-8">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white mb-2 leading-snug text-balance">
              Một tài khoản. Mọi thiết bị.
            </h1>
            <p className="text-sm font-semibold text-neutral-200">
              Chỉ dành cho bạn.
            </p>
            <p className="text-xs text-neutral-300 mt-1">
              Đăng nhập để bắt đầu trải nghiệm
            </p>
          </div>

          {/* Error Banner */}
          {error && (
            <div role="alert" className="mb-6 p-3.5 rounded-2xl bg-rose-950/60 border border-rose-800/80 text-rose-200 text-xs flex items-center gap-2.5 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Đang khôi phục phiên 2FA sau callback Google */}
          {twoFactorLoadingPending ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-xs text-neutral-300">
              <Loader2 className="w-6 h-6 text-blue-400 animate-spin" aria-hidden="true" />
              <span>Đang tải bước xác thực Google Authenticator…</span>
            </div>
          ) : twoFactorToken ? (
            <form onSubmit={handleVerifyTwoFactor} className="space-y-5">
              <div className="p-4 rounded-2xl bg-blue-950/40 border border-blue-800/60 text-xs text-blue-200 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-white mb-1">Xác thực 2 bước (2FA)</p>
                  <p className="text-blue-200/90 leading-relaxed">
                    {twoFactorMode === 'totp' ? (
                      <>
                        Mở ứng dụng Google Authenticator và nhập mã 6 chữ số cho tài khoản{' '}
                        <span className="font-semibold text-white">{email}</span>.
                      </>
                    ) : (
                      <>
                        Nhập một mã dự phòng khẩn cấp (10 ký tự) đã lưu cho tài khoản{' '}
                        <span className="font-semibold text-white">{email}</span>.
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={twoFactorMode === 'totp' ? 'login-otp-0' : 'login-recovery-code'}
                    className="block w-fit cursor-pointer text-xs font-medium text-neutral-300"
                  >
                    {twoFactorMode === 'totp' ? 'Mã xác thực 6 số' : 'Mã dự phòng khẩn cấp'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setTwoFactorMode((prev) => (prev === 'totp' ? 'recovery' : 'totp'));
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-400 hover:text-blue-300 cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3" aria-hidden="true" />
                    {twoFactorMode === 'totp' ? 'Dùng mã dự phòng' : 'Nhập mã 6 số'}
                  </button>
                </div>

                {twoFactorMode === 'totp' ? (
                  <>
                    <OtpSixDigitInput
                      key={`login-otp-${otpErrorNonce}`}
                      idPrefix="login-otp"
                      value={otpCode}
                      onChange={(val) => {
                        setOtpCode(val);
                        if (error) setError('');
                      }}
                      disabled={loading}
                      hasError={Boolean(error)}
                      theme="dark"
                      autoFocus
                    />
                    <p className="text-[11px] text-neutral-400">
                      Bạn có thể gõ từng số hoặc dán trực tiếp cả 6 chữ số (Ctrl+V).
                    </p>
                  </>
                ) : (
                  <>
                    <input
                      id="login-recovery-code"
                      name="recoveryCode"
                      type="text"
                      autoComplete="off"
                      autoFocus
                      value={recoveryCode}
                      onChange={(e) => {
                        setRecoveryCode(e.target.value.toUpperCase());
                        if (error) setError('');
                      }}
                      placeholder="Ví dụ: ABCDE-23456"
                      className="w-full px-4 py-3 bg-[#24262b] border border-neutral-700/80 rounded-xl font-mono text-sm tracking-wider text-white uppercase placeholder:text-neutral-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-colors"
                    />
                    <p className="text-[11px] text-neutral-400">
                      Mỗi mã dự phòng chỉ sử dụng được một lần duy nhất.
                    </p>
                  </>
                )}
              </div>

              <button
                type="submit"
                disabled={loading || !canSubmitTwoFactor}
                className="w-full py-3.5 px-4 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-bold tracking-wide transition-colors shadow-lg shadow-blue-900/30 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer"
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  'Xác nhận đăng nhập'
                )}
              </button>

              <button
                type="button"
                onClick={handleBackToCredentials}
                className="w-full py-2.5 px-4 rounded-xl bg-[#24262b] hover:bg-[#2c2e34] text-xs font-semibold text-neutral-300 border border-neutral-700/60 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                Quay lại đăng nhập tài khoản khác
              </button>
            </form>
          ) : (
            <>
              <form onSubmit={handleSubmit} className="space-y-5">
                {/* Fake Hidden Form Field (Honeypot) to trap automated credential stuffing bots */}
                <div aria-hidden="true" className="absolute -left-[9999px] w-px h-px overflow-hidden opacity-0 pointer-events-none">
                  <label htmlFor="login-website-url">Website</label>
                  <input
                    id="login-website-url"
                    name="website_url"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                {/* Email Input */}
                <div>
                  <label htmlFor="login-email" className="block w-fit cursor-pointer text-xs font-medium text-neutral-300 mb-1.5">
                    Địa chỉ email
                  </label>
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Nhập email của bạn"
                    className="w-full px-4 py-3 bg-[#24262b] border border-neutral-700/80 rounded-xl text-sm text-white placeholder:text-neutral-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-colors"
                  />
                </div>

                {/* Password Input */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="login-password" className="block w-fit cursor-pointer text-xs font-medium text-neutral-300">
                      Mật khẩu
                    </label>
                  </div>
                  <div className="relative">
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Nhập mật khẩu của bạn"
                      className="w-full px-4 py-3 pr-11 bg-[#24262b] border border-neutral-700/80 rounded-xl text-sm text-white placeholder:text-neutral-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-1 inset-y-0 my-auto w-10 h-10 flex items-center justify-center text-neutral-400 hover:text-white cursor-pointer"
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Remember Me Checkbox */}
                <div className="flex items-center">
                  <label className="relative inline-flex items-center gap-2.5 py-1.5 text-xs text-neutral-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="peer sr-only"
                    />
                    <span className="w-5 h-5 rounded-md border border-neutral-600 bg-[#24262b] peer-checked:bg-brand-blue peer-checked:border-brand-blue peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500/40 flex items-center justify-center transition-colors shrink-0">
                      {rememberMe && <Check className="w-3.5 h-3.5 text-white stroke-[2.5]" />}
                    </span>
                    <span>Nhớ ID của tôi</span>
                  </label>
                </div>

                {/* Primary Submit Button */}
                <button
                  type="submit"
                  disabled={loading || googleRedirecting}
                  className="w-full py-3.5 px-4 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-bold tracking-wide transition-colors shadow-lg shadow-blue-900/30 disabled:opacity-50 flex items-center justify-center cursor-pointer"
                >
                  {loading ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    'Tiếp'
                  )}
                </button>
              </form>

              {/* Đường phân cách và nút Đăng nhập bằng Google OAuth 2.0 thật */}
              <div className="mt-6">
                <div className="relative flex items-center justify-center mb-4">
                  <div className="w-full border-t border-neutral-800" />
                  <span className="px-3 bg-[#191a1d] text-[11px] text-neutral-400 uppercase tracking-wider shrink-0">
                    hoặc
                  </span>
                  <div className="w-full border-t border-neutral-800" />
                </div>

                <button
                  type="button"
                  disabled={loading || googleRedirecting}
                  onClick={handleGoogleLogin}
                  className="w-full py-3 px-4 rounded-xl bg-[#24262b] hover:bg-[#2c2e35] text-xs sm:text-sm font-semibold text-neutral-100 border border-neutral-700/80 flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {googleRedirecting ? (
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400" aria-hidden="true" />
                  ) : (
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                      />
                    </svg>
                  )}
                  <span>
                    {googleRedirecting ? 'Đang chuyển hướng sang Google…' : 'Đăng nhập bằng Google'}
                  </span>
                </button>

                {showGoogleSetupHint && (
                  <div className="mt-3 p-3.5 rounded-2xl bg-amber-950/40 border border-amber-700/60 text-[11px] text-amber-200 leading-relaxed">
                    Máy chủ chưa điền <code className="text-amber-100">GOOGLE_CLIENT_ID</code> và{' '}
                    <code className="text-amber-100">GOOGLE_CLIENT_SECRET</code> trong{' '}
                    <code className="text-amber-100">backend/.env</code>. Sau khi điền và khởi động lại backend, nút này sẽ đăng nhập Google trực tiếp.
                  </div>
                )}

                {/* Chỉ báo rõ hệ thống hỗ trợ bảo mật 2 lớp Google Authenticator ở bước 2 */}
                <p className="mt-3.5 text-[11px] text-neutral-400 flex items-center justify-center gap-1.5 text-center">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>Tài khoản bật 2FA sẽ tự động yêu cầu mã Google Authenticator ở bước tiếp theo.</span>
                </p>
              </div>
            </>
          )}

          {/* Links: Hỗ trợ tài khoản | Register */}
          <div className="flex items-center justify-center gap-4 text-xs text-neutral-300 mt-6 pt-4 border-t border-neutral-800">
            <button
              type="button"
              onClick={() => setShowFindIdHelp((prev) => !prev)}
              className="py-2 inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Quên email / cần hỗ trợ?
            </button>
            <span className="text-neutral-500">•</span>
            <Link href={redirectPath ? `/register?redirect=${encodeURIComponent(redirectPath)}` : '/register'} className="py-2 inline-block text-blue-400 hover:text-blue-300 font-semibold transition-colors">
              Tạo tài khoản
            </Link>
          </div>

          {showFindIdHelp && (
            <div className="mt-4 p-4 rounded-2xl bg-[#24262b] border border-neutral-700/80 text-xs text-neutral-300 leading-relaxed space-y-1">
              <p className="font-semibold text-white">Hỗ trợ tra cứu tài khoản TechStore</p>
              <p>
                Nếu bạn quên địa chỉ email, mật khẩu hoặc mất ứng dụng Authenticator cùng mã dự phòng, vui lòng liên hệ đội ngũ hỗ trợ qua email{' '}
                <span className="font-semibold text-blue-400">support@techstore.vn</span> hoặc hotline{' '}
                <span className="font-semibold text-white tabular-nums">1800 6868</span> (miễn phí).
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="max-w-4xl mx-auto text-center text-xs text-neutral-400 space-y-2">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap justify-center gap-x-5 gap-y-2">
          <span className="whitespace-nowrap">Điều khoản và Điều kiện</span>
          <span className="whitespace-nowrap">Thông báo về quyền riêng tư</span>
          <span className="whitespace-nowrap">Bảo mật tài khoản</span>
          <span className="whitespace-nowrap">Hotline: 1800 6868</span>
        </div>
        <p>Copyright © 2026 TechStore. All Rights Reserved.</p>
      </div>
    </div>
  );
}
