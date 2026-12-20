'use client';

// Component ô nhập mã OTP 6 chữ số dùng chung cho thiết lập, tắt và đăng nhập 2FA
import { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

// Hiển thị 6 ô nhập số riêng biệt hỗ trợ tự tiến ô, dán nhanh và hiệu ứng rung khi lỗi
export default function OtpSixDigitInput({
  idPrefix,
  value,
  onChange,
  disabled = false,
  hasError = false,
  theme = 'light',
  autoFocus = false,
}) {
  const inputRefs = useRef([]);
  const shouldReduceMotion = useReducedMotion();
  const digits = Array.from({ length: 6 }, (_, index) => value[index] || '');
  const isDark = theme === 'dark';

  // Tự động đưa focus vào ô đầu tiên khi hiển thị bước xác thực 2FA nếu được yêu cầu
  useEffect(() => {
    if (autoFocus && !disabled) {
      inputRefs.current[0]?.focus();
    }
  }, [autoFocus, disabled]);

  // Cập nhật ký tự tại vị trí index và tự động chuyển focus sang ô kế tiếp
  const handleDigitChange = (index, rawValue) => {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      onChange(next.join(''));
      return;
    }

    // Trường hợp autofill hoặc nhập nhiều ký tự vào cùng một ô
    const next = [...digits];
    let cursor = index;
    for (const ch of cleaned) {
      if (cursor >= 6) break;
      next[cursor] = ch;
      cursor += 1;
    }
    onChange(next.join(''));

    const focusIndex = Math.min(cursor, 5);
    inputRefs.current[focusIndex]?.focus();
  };

  // Xử lý Backspace lùi ô và phím mũi tên trái/phải
  const handleKeyDown = (index, event) => {
    if (event.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        onChange(next.join(''));
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        onChange(next.join(''));
        inputRefs.current[index - 1]?.focus();
      }
      event.preventDefault();
      return;
    }

    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
      return;
    }

    if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  // Hỗ trợ dán nguyên mã 6 chữ số từ clipboard vào bất kỳ ô nào
  const handlePaste = (event) => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    event.preventDefault();
    onChange(pasted);
    const focusIndex = Math.min(pasted.length, 5);
    inputRefs.current[focusIndex]?.focus();
  };

  // Xác định màu viền và nền theo trạng thái lỗi, đã nhập và giao diện sáng/tối
  const getBoxClassName = (digit) => {
    if (isDark) {
      if (hasError) {
        return 'border-rose-500 bg-rose-950/40 text-rose-200 focus-visible:border-rose-400 focus-visible:ring-rose-500/30';
      }
      if (digit) {
        return 'border-blue-500 bg-blue-950/30 text-white focus-visible:border-blue-400 focus-visible:ring-blue-500/30';
      }
      return 'border-neutral-700/80 bg-[#24262b] text-white focus-visible:border-blue-500 focus-visible:ring-blue-500/25';
    }

    if (hasError) {
      return 'border-rose-400 dark:border-rose-600 bg-rose-50/40 dark:bg-rose-950/20 text-rose-700 dark:text-rose-200 focus-visible:border-rose-500 focus-visible:ring-brand-blue/30';
    }
    if (digit) {
      return 'border-brand-blue bg-blue-50/30 dark:bg-blue-950/20 text-neutral-900 dark:text-white focus-visible:ring-brand-blue/30';
    }
    return 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white focus-visible:border-brand-blue focus-visible:ring-brand-blue/30';
  };

  return (
    <motion.div
      animate={hasError && !shouldReduceMotion ? { x: [0, -6, 6, -4, 4, 0] } : { x: 0 }}
      transition={{ duration: 0.3 }}
      className="flex items-center justify-center sm:justify-start gap-2"
      onPaste={handlePaste}
    >
      {digits.map((digit, index) => (
        <div key={index} className={`flex items-center ${index === 3 ? 'ml-2' : ''}`}>
          <input
            ref={(el) => {
              inputRefs.current[index] = el;
            }}
            id={`${idPrefix}-${index}`}
            name={`${idPrefix}-${index}`}
            type="text"
            inputMode="numeric"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            spellCheck={false}
            maxLength={6}
            disabled={disabled}
            aria-label={`Chữ số OTP thứ ${index + 1}`}
            value={digit}
            onChange={(e) => handleDigitChange(index, e.target.value)}
            onKeyDown={(e) => handleKeyDown(index, e)}
            onFocus={(e) => e.target.select()}
            className={`w-10 h-12 sm:w-11 sm:h-12 rounded-xl border text-center text-lg font-mono font-bold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 ${getBoxClassName(digit)} disabled:opacity-50`}
          />
        </div>
      ))}
    </motion.div>
  );
}
