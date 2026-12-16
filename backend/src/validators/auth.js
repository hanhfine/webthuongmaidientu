import { z } from 'zod';
import { sanitizeText } from '../lib/sanitize.js';

const email = z.string().trim().toLowerCase().email('Email không hợp lệ');

export const registerSchema = z.object({
  email,
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự'),
  // Kiểm tra nội dung còn lại sau khi loại thẻ HTML.
  fullName: z.string().transform(sanitizeText).pipe(z.string().min(1, 'Họ tên bắt buộc')),
  phone: z.string().trim().optional(),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Mật khẩu bắt buộc'),
});

// Kiểm tra định dạng mã OTP 6 chữ số từ ứng dụng xác thực
const totpCode = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Mã xác thực phải gồm đúng 6 chữ số');

// Schema xác nhận bật 2FA sau khi thêm khóa vào ứng dụng xác thực
export const verifyTwoFactorSetupSchema = z.object({
  code: totpCode,
});

// Schema xác thực mã 2FA ở bước đăng nhập thứ hai
export const verifyTwoFactorLoginSchema = z.object({
  tempToken: z.string().trim().min(1, 'Phiên xác thực 2FA không hợp lệ'),
  code: totpCode,
});

// Schema tắt 2FA yêu cầu đúng mật khẩu và mã OTP hiện tại
export const disableTwoFactorSchema = z.object({
  password: z.string().min(1, 'Mật khẩu bắt buộc'),
  code: totpCode,
});
