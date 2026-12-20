import { z } from 'zod';
import { sanitizeText } from '../lib/sanitize.js';

const email = z.string().trim().toLowerCase().email('Email không hợp lệ');

export const registerSchema = z.object({
  email,
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự'),
  // Kiểm tra nội dung còn lại sau khi loại thẻ HTML.
  fullName: z.string().transform(sanitizeText)
    .pipe(z.string().min(1, 'Họ tên bắt buộc').max(100, 'Họ tên tối đa 100 ký tự')),
  phone: z.string().trim().optional(),
});

// Chỉ nhận tên hoặc số điện thoại, null yêu cầu xóa số.
export const profileSchema = z.object({
  fullName: registerSchema.shape.fullName.optional(),
  phone: z.string().transform(sanitizeText)
    .pipe(z.string().regex(/^(?:0|\+?84)[0-9]{9}$/, 'Số điện thoại không hợp lệ'))
    .nullable().optional(),
}).strict().refine(
  data => data.fullName !== undefined || data.phone !== undefined,
  'Cần cập nhật ít nhất một trường',
);

// Giữ nguyên khoảng trắng trong cả hai mật khẩu.
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Cần nhập mật khẩu hiện tại'),
  newPassword: z.string().min(8, 'Mật khẩu mới tối thiểu 8 ký tự'),
}).strict();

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
