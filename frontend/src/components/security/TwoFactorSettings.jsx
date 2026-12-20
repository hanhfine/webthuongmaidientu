'use client';

// Component dùng chung cho thiết lập, quản lý mã dự phòng và tắt xác thực 2 bước (2FA - TOTP)
import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  ShieldCheck,
  ShieldOff,
  KeyRound,
  Copy,
  Check,
  AlertCircle,
  QrCode,
  Eye,
  EyeOff,
  Smartphone,
  LockKeyhole,
  Loader2,
  CheckCircle2,
  Download,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import api from '@/lib/api';
import OtpSixDigitInput from './OtpSixDigitInput';

const COMPATIBLE_APPS = ['Google Authenticator', 'Microsoft Authenticator', 'Authy', '1Password'];
const RECOVERY_CLEAN_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/;

// Chia chuỗi khóa bí mật thành từng nhóm 4 ký tự để dễ đối chiếu bằng mắt khi nhập tay
function formatSecretGroups(secret) {
  if (!secret) return '';
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

// Chuẩn hóa chuỗi mã dự phòng người dùng nhập để kiểm tra trước khi gửi API
function normalizeRecoveryInput(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

// Hiển thị giao diện bật/tắt 2FA, nút Hủy sạch 2 bước và quản lý 8 mã dự phòng khẩn cấp
export default function TwoFactorSettings({ embedded = false }) {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const shouldReduceMotion = useReducedMotion();

  const [setupData, setSetupData] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState(false);
  const [setupCode, setSetupCode] = useState('');
  const [cancellingSetup, setCancellingSetup] = useState(false);

  // Danh sách 8 mã dự phòng hiển thị đúng một lần sau khi bật 2FA hoặc tạo lại mã
  const [freshRecoveryCodes, setFreshRecoveryCodes] = useState(null);
  const [copiedAllCodes, setCopiedAllCodes] = useState(false);

  // Trạng thái khung phụ khi tài khoản đã bật 2FA: 'overview' | 'disable' | 'regenerate'
  const [activePanel, setActivePanel] = useState('overview');

  // State biểu mẫu tắt 2FA (hỗ trợ cả mã 6 số Authenticator lẫn mã dự phòng)
  const [disableMode, setDisableMode] = useState('totp');
  const [disablePassword, setDisablePassword] = useState('');
  const [showDisablePassword, setShowDisablePassword] = useState(false);
  const [disableCode, setDisableCode] = useState('');
  const [disableRecoveryCode, setDisableRecoveryCode] = useState('');

  // State biểu mẫu tạo lại 8 mã dự phòng mới
  const [regenPassword, setRegenPassword] = useState('');
  const [showRegenPassword, setShowRegenPassword] = useState(false);
  const [regenCode, setRegenCode] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [error, setError] = useState('');
  const [errorNonce, setErrorNonce] = useState(0);

  // Tạo ảnh mã QR trực tiếp trên trình duyệt từ otpauthUrl (không gửi secret ra bên thứ 3)
  useEffect(() => {
    let cancelled = false;

    if (!setupData?.otpauthUrl) {
      setQrDataUrl('');
      setQrLoading(false);
      setQrError(false);
      return undefined;
    }

    const generateQrImage = async () => {
      try {
        setQrLoading(true);
        setQrError(false);
        const dataUrl = await QRCode.toDataURL(setupData.otpauthUrl, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#111827',
            light: '#ffffff',
          },
        });
        if (!cancelled) {
          setQrDataUrl(dataUrl);
        }
      } catch {
        if (!cancelled) {
          setQrDataUrl('');
          setQrError(true);
        }
      } finally {
        if (!cancelled) {
          setQrLoading(false);
        }
      }
    };

    generateQrImage();

    return () => {
      cancelled = true;
    };
  }, [setupData?.otpauthUrl]);

  // Đặt thông báo lỗi kèm tăng biến đếm để kích hoạt hiệu ứng rung nhẹ ô OTP
  const triggerError = (message) => {
    setError(message);
    setErrorNonce((prev) => prev + 1);
  };

  // Xóa trắng toàn bộ ô nhập của form tắt 2FA và quay về màn hình trạng thái gọn
  const handleCancelDisable = () => {
    setDisablePassword('');
    setShowDisablePassword(false);
    setDisableCode('');
    setDisableRecoveryCode('');
    setDisableMode('totp');
    setError('');
    setActivePanel('overview');
  };

  // Xóa trắng toàn bộ ô nhập của form tạo lại mã dự phòng và quay về màn hình tổng quan
  const handleCancelRegenerate = () => {
    setRegenPassword('');
    setShowRegenPassword(false);
    setRegenCode('');
    setError('');
    setActivePanel('overview');
  };

  // Gọi API khởi tạo khóa bí mật 2FA tạm thời
  const handleStartSetup = async () => {
    setError('');
    try {
      setSubmitting(true);
      const data = await api.post('/api/auth/2fa/setup');
      setSetupData(data);
      setSetupCode('');
      toast.info('Đã tạo mã QR 2FA, hãy quét bằng ứng dụng xác thực');
    } catch (err) {
      triggerError(err.message || 'Không thể khởi tạo 2FA. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  // Hủy thiết lập 2FA dở: gọi API xóa khóa tạm ở DB rồi đóng khung QR trên giao diện
  const handleCancelSetup = async () => {
    try {
      setCancellingSetup(true);
      await api.post('/api/auth/2fa/cancel-setup');
    } catch {
      // Vẫn đóng khung thiết lập trên giao diện nếu mạng gián đoạn
    } finally {
      setCancellingSetup(false);
      setSetupData(null);
      setQrDataUrl('');
      setSetupCode('');
      setError('');
      toast.info('Đã hủy thiết lập xác thực 2 bước');
    }
  };

  // Sao chép khóa bí mật TOTP nguyên bản vào clipboard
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

  // Sao chép trọn bộ 8 mã dự phòng vào clipboard
  const handleCopyAllRecoveryCodes = async () => {
    if (!freshRecoveryCodes?.length) return;
    const content = freshRecoveryCodes.join('\n');
    try {
      await navigator.clipboard.writeText(content);
      setCopiedAllCodes(true);
      toast.success('Đã sao chép 8 mã dự phòng');
      setTimeout(() => setCopiedAllCodes(false), 2000);
    } catch {
      toast.error('Không thể tự sao chép, vui lòng chọn tải tệp .txt');
    }
  };

  // Tải danh sách 8 mã dự phòng về máy dưới dạng tệp văn bản thuần
  const handleDownloadRecoveryCodes = () => {
    if (!freshRecoveryCodes?.length) return;
    const lines = [
      'TechStore - Mã dự phòng xác thực 2 bước (2FA)',
      `Tài khoản: ${user?.email || ''}`,
      'Mỗi mã chỉ sử dụng được một lần duy nhất. Hãy cất giữ nơi an toàn.',
      '',
      ...freshRecoveryCodes,
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'techstore-2fa-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success('Đã tải tệp mã dự phòng');
  };

  // Gửi mã 6 số đầu tiên để kích hoạt 2FA và nhận 8 mã dự phòng dùng 1 lần
  const handleConfirmSetup = async (e) => {
    e.preventDefault();
    setError('');

    const cleanedCode = setupCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanedCode)) {
      triggerError('Vui lòng nhập đủ 6 chữ số từ ứng dụng xác thực.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await api.post('/api/auth/2fa/verify-setup', { code: cleanedCode });
      await refreshUser();
      setSetupData(null);
      setQrDataUrl('');
      setSetupCode('');
      setActivePanel('overview');
      if (Array.isArray(res?.recoveryCodes) && res.recoveryCodes.length > 0) {
        setFreshRecoveryCodes(res.recoveryCodes);
      }
      toast.success('Đã bật xác thực 2 bước (2FA) thành công!');
    } catch (err) {
      triggerError(err.message || 'Mã xác thực 2FA không đúng hoặc đã hết hạn.');
    } finally {
      setSubmitting(false);
    }
  };

  // Gửi xác minh để tạo lại 8 mã dự phòng mới và vô hiệu hóa bộ mã cũ
  const handleRegenerateCodes = async (e) => {
    e.preventDefault();
    setError('');

    const requiresPassword = user?.hasPassword !== false;
    const cleanedCode = regenCode.replace(/\s+/g, '');
    if (requiresPassword && !regenPassword) {
      triggerError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (!/^\d{6}$/.test(cleanedCode)) {
      triggerError('Vui lòng nhập đủ 6 chữ số từ ứng dụng xác thực.');
      return;
    }

    try {
      setSubmitting(true);
      const payload = requiresPassword
        ? { password: regenPassword, code: cleanedCode }
        : { code: cleanedCode };
      const res = await api.post('/api/auth/2fa/recovery-codes/regenerate', payload);
      await refreshUser();
      setRegenPassword('');
      setShowRegenPassword(false);
      setRegenCode('');
      setActivePanel('overview');
      if (Array.isArray(res?.recoveryCodes) && res.recoveryCodes.length > 0) {
        setFreshRecoveryCodes(res.recoveryCodes);
      }
      toast.success('Đã tạo lại 8 mã dự phòng mới');
    } catch (err) {
      triggerError(err.message || 'Không thể tạo lại mã dự phòng. Kiểm tra lại thông tin xác minh.');
    } finally {
      setSubmitting(false);
    }
  };

  // Gửi mật khẩu (nếu có) cùng mã OTP 6 số hoặc mã dự phòng để tắt 2FA
  const handleDisableTwoFactor = async (e) => {
    e.preventDefault();
    setError('');

    const requiresPassword = user?.hasPassword !== false;
    if (requiresPassword && !disablePassword) {
      triggerError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }

    const payload = requiresPassword ? { password: disablePassword } : {};
    if (disableMode === 'recovery') {
      const normalizedRecovery = normalizeRecoveryInput(disableRecoveryCode);
      if (!RECOVERY_CLEAN_REGEX.test(normalizedRecovery)) {
        triggerError('Mã dự phòng phải gồm đúng 10 ký tự (ví dụ: ABCDE-23456).');
        return;
      }
      payload.recoveryCode = disableRecoveryCode.trim();
    } else {
      const cleanedCode = disableCode.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanedCode)) {
        triggerError('Vui lòng nhập đủ 6 chữ số từ ứng dụng xác thực.');
        return;
      }
      payload.code = cleanedCode;
    }

    try {
      setSubmitting(true);
      await api.post('/api/auth/2fa/disable', payload);
      await refreshUser();
      handleCancelDisable();
      setFreshRecoveryCodes(null);
      toast.success('Đã tắt xác thực 2 bước (2FA)');
    } catch (err) {
      triggerError(err.message || 'Không thể tắt 2FA. Kiểm tra lại thông tin xác minh.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) return null;

  const hasPassword = user.hasPassword !== false;
  const recoveryRemaining =
    typeof user.recoveryCodesRemaining === 'number' ? user.recoveryCodesRemaining : 0;

  const wrapperClass = embedded
    ? 'flex-1 flex flex-col'
    : 'bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 rounded-2xl shadow-sm overflow-hidden flex flex-col';

  const transitionConfig = shouldReduceMotion
    ? { duration: 0 }
    : { duration: 0.2, ease: [0.22, 1, 0.36, 1] };

  const currentStep = setupCode.length > 0 ? 2 : 1;
  const disableReady =
    (!hasPassword || Boolean(disablePassword)) &&
    (disableMode === 'recovery'
      ? RECOVERY_CLEAN_REGEX.test(normalizeRecoveryInput(disableRecoveryCode))
      : disableCode.length === 6);
  const regenReady = (!hasPassword || Boolean(regenPassword)) && regenCode.length === 6;

  return (
    <div className={wrapperClass}>
      {/* Tiêu đề và nhãn trạng thái bật/tắt 2FA */}
      <div className="px-6 sm:px-8 py-6 border-b border-neutral-100 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-neutral-900 dark:text-white text-balance">
            Bảo mật 2 bước (2FA)
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            Thêm lớp mã xác thực 6 số mỗi 30 giây cho tài khoản{' '}
            <span className="font-medium text-neutral-800 dark:text-neutral-200" translate="no">
              {user.email}
            </span>
            .
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 w-fit border ${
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
      </div>

      {/* Khu vực nội dung chính với hiệu ứng chuyển trạng thái mượt */}
      <AnimatePresence mode="wait">
        {freshRecoveryCodes ? (
          <motion.div
            key="2fa-recovery-codes"
            initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
            transition={transitionConfig}
            className="flex-1 flex flex-col"
          >
            <div className="px-6 sm:px-8 py-6 space-y-5 flex-1">
              {/* Cảnh báo lưu 8 mã dự phòng dùng một lần */}
              <div className="p-4 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                    Lưu ngay 8 mã dự phòng khẩn cấp
                  </p>
                  <p className="text-xs text-amber-800/90 dark:text-amber-300/90 mt-1 leading-relaxed">
                    Những mã này chỉ hiển thị <strong>một lần duy nhất</strong>. Nếu bạn lỡ mất điện thoại hoặc xóa ứng dụng Authenticator, hãy dùng một trong các mã dưới đây để đăng nhập hoặc tắt 2FA.
                  </p>
                </div>
              </div>

              {/* Lưới 8 mã dự phòng dễ đọc */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/90 dark:border-neutral-800">
                {freshRecoveryCodes.map((code) => (
                  <code
                    key={code}
                    translate="no"
                    className="px-3 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-center font-mono text-xs font-bold tracking-wider text-neutral-900 dark:text-neutral-100 tabular-nums select-all"
                  >
                    {code}
                  </code>
                ))}
              </div>

              {/* Nút sao chép và tải tệp mã dự phòng */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyAllRecoveryCodes}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  {copiedAllCodes ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {copiedAllCodes ? 'Đã sao chép tất cả' : 'Sao chép tất cả'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRecoveryCodes}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Tải tệp (.txt)
                </button>
              </div>
            </div>

            <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto">
              <button
                type="button"
                onClick={() => {
                  setFreshRecoveryCodes(null);
                  setCopiedAllCodes(false);
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                Tôi đã lưu mã, tiếp tục
              </button>
            </div>
          </motion.div>
        ) : !user.twoFactorEnabled ? (
          !setupData ? (
            <motion.div
              key="2fa-idle"
              initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
              transition={transitionConfig}
              className="flex-1 flex flex-col"
            >
              <div className="px-6 sm:px-8 py-6 space-y-6 flex-1">
                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Thẻ giới thiệu phương thức ứng dụng xác thực TOTP */}
                <div className="p-5 rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                    <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-100 dark:border-blue-900 text-brand-blue flex items-center justify-center shrink-0">
                      <Smartphone className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3">
                      <div>
                        <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                          Ứng dụng xác thực (Authenticator App)
                        </h2>
                        <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 mt-1 leading-relaxed">
                          Tạo mã bảo mật dùng một lần trực tiếp trên điện thoại, kèm 8 mã dự phòng khẩn cấp khi bạn cần khôi phục.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {COMPATIBLE_APPS.map((appName) => (
                          <span
                            key={appName}
                            translate="no"
                            className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-[11px] font-medium text-neutral-600 dark:text-neutral-300"
                          >
                            {appName}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Tóm tắt 3 bước thiết lập giúp người dùng hình dung nhanh trước khi bấm */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="p-4 rounded-xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900/60">
                    <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-brand-blue flex items-center justify-center mb-2.5">
                      <QrCode className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <p className="text-xs font-semibold text-neutral-900 dark:text-white">1. Quét mã QR</p>
                    <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                      Dùng camera trong ứng dụng xác thực để liên kết tài khoản tức thì.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900/60">
                    <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-brand-blue flex items-center justify-center mb-2.5">
                      <KeyRound className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <p className="text-xs font-semibold text-neutral-900 dark:text-white">2. Nhập mã 6 số</p>
                    <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                      Xác nhận mã đầu tiên để nhận ngay 8 mã dự phòng dùng khi mất máy.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900/60">
                    <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-2.5">
                      <LockKeyhole className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <p className="text-xs font-semibold text-neutral-900 dark:text-white">3. Bảo vệ tài khoản</p>
                    <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                      Mọi lần đăng nhập mới sẽ yêu cầu thêm mã 6 số từ điện thoại của bạn.
                    </p>
                  </div>
                </div>
              </div>

              {/* Thanh hành động đáy đồng nhất với các tab còn lại */}
              <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleStartSetup}
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <QrCode className="w-4 h-4" aria-hidden="true" />
                  )}
                  {submitting ? 'Đang tạo mã QR…' : 'Thiết lập 2FA bằng mã QR'}
                </button>
                <span className="text-xs text-neutral-500">
                  Mất khoảng 30 giây để hoàn tất
                </span>
              </div>
            </motion.div>
          ) : (
            <motion.form
              key="2fa-setup"
              onSubmit={handleConfirmSetup}
              initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
              transition={transitionConfig}
              className="flex-1 flex flex-col"
            >
              <div className="px-6 sm:px-8 py-6 space-y-6 flex-1">
                {/* Thanh tiến trình 2 bước trực quan */}
                <div className="flex items-center gap-3 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-brand-blue">
                    <span className="w-6 h-6 rounded-full bg-brand-blue text-white flex items-center justify-center text-[11px] font-bold tabular-nums">
                      1
                    </span>
                    <span>Quét mã QR</span>
                  </div>
                  <div className="flex-1 h-px bg-neutral-200 dark:bg-neutral-800" />
                  <div
                    className={`flex items-center gap-2 font-semibold transition-colors ${
                      currentStep === 2 ? 'text-brand-blue' : 'text-neutral-500'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold tabular-nums transition-colors ${
                        currentStep === 2
                          ? 'bg-brand-blue text-white'
                          : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border border-neutral-200 dark:border-neutral-700'
                      }`}
                    >
                      2
                    </span>
                    <span>Xác nhận mã 6 số</span>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Khối Bước 1: Thẻ QR định vị + khóa dự phòng */}
                <div className="p-5 rounded-2xl bg-neutral-50/80 dark:bg-neutral-800/40 border border-neutral-200/90 dark:border-neutral-800">
                  <div className="grid grid-cols-1 md:grid-cols-[212px_minmax(0,1fr)] gap-6 items-center">
                    <div className="relative mx-auto md:mx-0 p-4 rounded-2xl bg-white border border-neutral-200 shadow-xs w-[212px] h-[212px] flex items-center justify-center">
                      <span className="pointer-events-none absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 border-brand-blue/70 rounded-tl-md" aria-hidden="true" />
                      <span className="pointer-events-none absolute top-2 right-2 w-3.5 h-3.5 border-t-2 border-r-2 border-brand-blue/70 rounded-tr-md" aria-hidden="true" />
                      <span className="pointer-events-none absolute bottom-2 left-2 w-3.5 h-3.5 border-b-2 border-l-2 border-brand-blue/70 rounded-bl-md" aria-hidden="true" />
                      <span className="pointer-events-none absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 border-brand-blue/70 rounded-br-md" aria-hidden="true" />

                      {qrLoading ? (
                        <div className="w-[176px] h-[176px] rounded-xl bg-neutral-200/80 animate-pulse flex items-center justify-center">
                          <Loader2 className="w-5 h-5 text-neutral-400 animate-spin" aria-hidden="true" />
                        </div>
                      ) : qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt="Mã QR thiết lập 2FA TechStore"
                          width={176}
                          height={176}
                          className="w-[176px] h-[176px] rounded-md"
                        />
                      ) : qrError ? (
                        <div className="w-[176px] h-[176px] flex flex-col items-center justify-center text-center text-xs text-neutral-500 p-2">
                          <QrCode className="w-7 h-7 text-neutral-400 mb-2" aria-hidden="true" />
                          Không tạo được ảnh QR. Hãy dùng khóa nhập tay bên cạnh.
                        </div>
                      ) : null}
                    </div>

                    <div className="space-y-4 min-w-0">
                      <div>
                        <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                          Quét mã bằng ứng dụng xác thực
                        </h2>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1 leading-relaxed">
                          Mở <strong>Google Authenticator</strong> (hoặc Authy / 1Password), chọn dấu <strong>+</strong> → <strong>Quét mã QR</strong> rồi hướng camera vào mã bên cạnh.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                          Không quét được? Nhập khóa thủ công:
                        </p>
                        <div className="flex items-center gap-2 p-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700">
                          <code
                            translate="no"
                            className="flex-1 min-w-0 px-2 font-mono text-xs font-semibold tracking-wider text-neutral-800 dark:text-neutral-100 break-all select-all"
                          >
                            {formatSecretGroups(setupData.secret)}
                          </code>
                          <button
                            type="button"
                            onClick={handleCopySecret}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40 ${
                              copiedSecret
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                            }`}
                          >
                            {copiedSecret ? (
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {copiedSecret ? 'Đã chép' : 'Sao chép'}
                          </button>
                        </div>
                        <p className="text-[11px] text-neutral-500">
                          Tài khoản: <span className="font-medium" translate="no">TechStore ({setupData.accountName})</span> · Loại khóa: Theo thời gian
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Khối Bước 2: 6 ô nhập mã xác thực */}
                <div className="space-y-2.5">
                  <label
                    htmlFor="setup-otp-0"
                    className="block text-sm font-semibold text-neutral-900 dark:text-white"
                  >
                    Nhập mã 6 chữ số hiển thị trên ứng dụng
                  </label>
                  <OtpSixDigitInput
                    key={`setup-${errorNonce}`}
                    idPrefix="setup-otp"
                    value={setupCode}
                    onChange={(val) => {
                      setSetupCode(val);
                      if (error) setError('');
                    }}
                    disabled={submitting || cancellingSetup}
                    hasError={Boolean(error)}
                  />
                  <p className="text-xs text-neutral-500">
                    Bạn có thể gõ từng số hoặc dán trực tiếp cả 6 chữ số (Ctrl+V).
                  </p>
                </div>
              </div>

              {/* Thanh hành động đáy đồng nhất kèm nút Hủy xóa khóa tạm trên server */}
              <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting || cancellingSetup || setupCode.length < 6}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  )}
                  {submitting ? 'Đang xác nhận…' : 'Xác nhận bật 2FA'}
                </button>
                <button
                  type="button"
                  disabled={submitting || cancellingSetup}
                  onClick={handleCancelSetup}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {cancellingSetup && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                  {cancellingSetup ? 'Đang hủy…' : 'Hủy'}
                </button>
              </div>
            </motion.form>
          )
        ) : activePanel === 'overview' ? (
          <motion.div
            key="2fa-enabled-overview"
            initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
            transition={transitionConfig}
            className="flex-1 flex flex-col"
          >
            <div className="px-6 sm:px-8 py-6 space-y-5 flex-1">
              {/* Banner trạng thái đang được bảo vệ gọn gàng */}
              <div className="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    Xác thực 2 bước đang hoạt động
                  </p>
                  <p className="text-xs text-emerald-800/90 dark:text-emerald-300/90 mt-0.5 leading-relaxed">
                    Mỗi lần đăng nhập bằng mật khẩu hoặc Google sẽ yêu cầu thêm mã 6 số từ ứng dụng xác thực của bạn.
                  </p>
                </div>
              </div>

              {/* Thẻ quản lý mã dự phòng khẩn cấp */}
              <div className="p-5 rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-800/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                      Mã dự phòng khẩn cấp
                    </h2>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums border ${
                        recoveryRemaining >= 3
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                          : recoveryRemaining > 0
                            ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                            : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                      }`}
                    >
                      Còn {recoveryRemaining}/8 mã
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    Dùng khi bạn mất điện thoại hoặc xóa nhầm app Authenticator. Tạo lại bộ mới sẽ vô hiệu hóa toàn bộ mã cũ.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setActivePanel('regenerate');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Tạo lại 8 mã mới
                </button>
              </div>
            </div>

            {/* Thanh hành động đáy: chỉ mở form tắt 2FA khi người dùng chủ động bấm */}
            <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setDisableMode('totp');
                  setActivePanel('disable');
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-rose-200 dark:border-rose-800/80 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
              >
                <ShieldOff className="w-4 h-4" aria-hidden="true" />
                Tắt xác thực 2 bước (2FA)
              </button>
              <span className="text-xs text-neutral-500">
                Yêu cầu xác minh trước khi tắt
              </span>
            </div>
          </motion.div>
        ) : activePanel === 'regenerate' ? (
          <motion.form
            key="2fa-regenerate"
            onSubmit={handleRegenerateCodes}
            initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
            transition={transitionConfig}
            className="flex-1 flex flex-col"
          >
            <div className="px-6 sm:px-8 py-6 space-y-5 flex-1">
              <div className="p-4 rounded-2xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                <p className="text-sm font-semibold text-blue-900 dark:text-blue-200">
                  Tạo lại 8 mã dự phòng mới
                </p>
                <p className="text-xs text-blue-800/90 dark:text-blue-300/90 mt-0.5 leading-relaxed">
                  Toàn bộ mã dự phòng cũ sẽ bị hủy ngay sau khi xác nhận.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-5">
                {hasPassword ? (
                  <div className="max-w-md">
                    <label
                      htmlFor="regen-password"
                      className="block text-sm font-semibold text-neutral-800 dark:text-neutral-200 mb-1.5"
                    >
                      Mật khẩu hiện tại <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="regen-password"
                        name="currentPassword"
                        type={showRegenPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={regenPassword}
                        onChange={(e) => {
                          setRegenPassword(e.target.value);
                          if (error) setError('');
                        }}
                        placeholder="Nhập mật khẩu của bạn…"
                        className="w-full px-3.5 py-2.5 pr-11 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegenPassword(!showRegenPassword)}
                        aria-label={showRegenPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-1 inset-y-0 my-auto w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer rounded-lg"
                      >
                        {showRegenPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-neutral-500">
                    Tài khoản đăng nhập bằng Google chưa đặt mật khẩu — chỉ cần nhập mã 6 số từ ứng dụng xác thực.
                  </p>
                )}

                <div className="space-y-2">
                  <label
                    htmlFor="regen-otp-0"
                    className="block text-sm font-semibold text-neutral-800 dark:text-neutral-200"
                  >
                    Mã 6 số từ ứng dụng xác thực <span className="text-rose-500">*</span>
                  </label>
                  <OtpSixDigitInput
                    key={`regen-${errorNonce}`}
                    idPrefix="regen-otp"
                    value={regenCode}
                    onChange={(val) => {
                      setRegenCode(val);
                      if (error) setError('');
                    }}
                    disabled={submitting}
                    hasError={Boolean(error)}
                  />
                </div>
              </div>
            </div>

            <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting || !regenReady}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-blue hover:bg-brand-blue-hover text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                )}
                {submitting ? 'Đang tạo mã…' : 'Xác nhận tạo lại'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCancelRegenerate}
                className="px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </motion.form>
        ) : (
          <motion.form
            key="2fa-disable-confirm"
            onSubmit={handleDisableTwoFactor}
            initial={{ opacity: 0, y: shouldReduceMotion ? 0 : 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: shouldReduceMotion ? 0 : -4 }}
            transition={transitionConfig}
            className="flex-1 flex flex-col"
          >
            <div className="px-6 sm:px-8 py-6 space-y-5 flex-1">
              <div className="p-4 rounded-2xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-rose-900 dark:text-rose-200">
                    Xác nhận tắt xác thực 2 bước (2FA)
                  </p>
                  <p className="text-xs text-rose-800/90 dark:text-rose-300/90 mt-0.5 leading-relaxed">
                    Sau khi tắt, tài khoản chỉ còn bảo vệ bằng mật khẩu hoặc Google và toàn bộ mã dự phòng hiện tại sẽ bị xóa.
                  </p>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs flex items-center gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-5">
                {hasPassword ? (
                  <div className="max-w-md">
                    <label
                      htmlFor="disable-password"
                      className="block text-sm font-semibold text-neutral-800 dark:text-neutral-200 mb-1.5"
                    >
                      Mật khẩu hiện tại <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="disable-password"
                        name="currentPassword"
                        type={showDisablePassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={disablePassword}
                        onChange={(e) => {
                          setDisablePassword(e.target.value);
                          if (error) setError('');
                        }}
                        placeholder="Nhập mật khẩu của bạn…"
                        className="w-full px-3.5 py-2.5 pr-11 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-sm text-neutral-900 dark:text-white focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                      />
                      <button
                        type="button"
                        onClick={() => setShowDisablePassword(!showDisablePassword)}
                        aria-label={showDisablePassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        className="absolute right-1 inset-y-0 my-auto w-9 h-9 flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer rounded-lg"
                      >
                        {showDisablePassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-neutral-500">
                    Tài khoản đăng nhập bằng Google chưa đặt mật khẩu — chỉ cần xác nhận bằng mã 6 số hoặc mã dự phòng.
                  </p>
                )}

                {/* Chuyển đổi giữa mã 6 số Authenticator và mã dự phòng khi mất điện thoại */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={disableMode === 'totp' ? 'disable-otp-0' : 'disable-recovery-code'}
                      className="block text-sm font-semibold text-neutral-800 dark:text-neutral-200"
                    >
                      {disableMode === 'totp'
                        ? 'Mã 6 số từ ứng dụng xác thực'
                        : 'Mã dự phòng khẩn cấp (10 ký tự)'}{' '}
                      <span className="text-rose-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setDisableMode((prev) => (prev === 'totp' ? 'recovery' : 'totp'));
                      }}
                      className="text-xs font-semibold text-brand-blue hover:underline cursor-pointer"
                    >
                      {disableMode === 'totp'
                        ? 'Mất ứng dụng? Dùng mã dự phòng'
                        : 'Quay lại nhập mã 6 số'}
                    </button>
                  </div>

                  {disableMode === 'totp' ? (
                    <OtpSixDigitInput
                      key={`disable-${errorNonce}`}
                      idPrefix="disable-otp"
                      value={disableCode}
                      onChange={(val) => {
                        setDisableCode(val);
                        if (error) setError('');
                      }}
                      disabled={submitting}
                      hasError={Boolean(error)}
                    />
                  ) : (
                    <input
                      id="disable-recovery-code"
                      name="recoveryCode"
                      type="text"
                      autoComplete="off"
                      value={disableRecoveryCode}
                      onChange={(e) => {
                        setDisableRecoveryCode(e.target.value.toUpperCase());
                        if (error) setError('');
                      }}
                      placeholder="Ví dụ: ABCDE-23456"
                      className="w-full max-w-md px-3.5 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 font-mono text-sm tracking-wider text-neutral-900 dark:text-white uppercase focus-visible:outline-none focus-visible:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue/25"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Thanh hành động đáy kèm nút Hủy đóng form & xóa trắng ô nhập */}
            <div className="px-6 sm:px-8 py-5 bg-neutral-50/70 dark:bg-neutral-800/30 border-t border-neutral-100 dark:border-neutral-800 mt-auto flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={submitting || !disableReady}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldOff className="w-4 h-4" aria-hidden="true" />
                )}
                {submitting ? 'Đang tắt 2FA…' : 'Xác nhận tắt 2FA'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCancelDisable}
                className="px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}
