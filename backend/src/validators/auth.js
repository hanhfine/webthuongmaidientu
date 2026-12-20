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

// Schema đặt mật khẩu lần đầu cho tài khoản tạo qua Google OAuth
export const setPasswordSchema = z.object({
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

// Kiểm tra định dạng mã dự phòng 10 ký tự (chấp nhận dấu gạch nối hoặc khoảng trắng)
const recoveryCodeField = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase().replace(/[\s-]+/g, ''))
  .pipe(
    z.string().regex(
      /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/,
      'Mã dự phòng không đúng định dạng (gồm 10 ký tự)',
    ),
  );

// Schema xác nhận bật 2FA sau khi thêm khóa vào ứng dụng xác thực
export const verifyTwoFactorSetupSchema = z.object({
  code: totpCode,
});

// Schema xác thực bước đăng nhập 2FA bằng mã 6 số hoặc một mã dự phòng
export const verifyTwoFactorLoginSchema = z.object({
  tempToken: z.string().trim().min(1, 'Phiên xác thực 2FA không hợp lệ'),
  code: totpCode.optional(),
  recoveryCode: recoveryCodeField.optional(),
}).refine(
  (data) => Boolean(data.code) !== Boolean(data.recoveryCode),
  { message: 'Vui lòng nhập mã 6 số hoặc một mã dự phòng' },
);

// Schema tắt 2FA yêu cầu mật khẩu (nếu tài khoản có mật khẩu) và mã OTP hoặc mã dự phòng
export const disableTwoFactorSchema = z.object({
  password: z.string().optional(),
  code: totpCode.optional(),
  recoveryCode: recoveryCodeField.optional(),
}).refine(
  (data) => Boolean(data.code) !== Boolean(data.recoveryCode),
  { message: 'Vui lòng nhập mã 6 số hoặc một mã dự phòng' },
);

// Schema tạo lại bộ mã dự phòng mới (yêu cầu mã OTP 6 số hiện tại)
export const regenerateRecoveryCodesSchema = z.object({
  password: z.string().optional(),
  code: totpCode,
}).strict();

// Bộ regex kiểm tra an toàn đồng nhất với validators/order.js cho sổ địa chỉ
const SAFE_LABEL_REGEX = /^[a-zA-Z0-9\sÀ-ỹ.,\-\/\(\)]+$/;
const SAFE_NAME_REGEX = /^[a-zA-Z0-9\sÀ-ỹ\.\-]+$/;
const SQLI_OR_XSS_DETECT = /['";<>\\]|--|\/\*|\*\//;
const VN_PHONE_REGEX = /^(?:0|\+?84)[0-9]{9}$/;
const SAFE_ADDRESS_REGEX = /^[a-zA-Z0-9\sÀ-ỹ,.\/\-#\(\)]+$/;

// Kiểm tra nhãn địa chỉ tùy chọn, bỏ qua regex khi chuỗi rỗng
const addressLabelField = z
  .string()
  .trim()
  .max(30, 'Nhãn địa chỉ tối đa 30 ký tự')
  .refine(
    (val) => val === '' || (!SQLI_OR_XSS_DETECT.test(val) && SAFE_LABEL_REGEX.test(val)),
    { message: 'Nhãn địa chỉ chứa ký tự không hợp lệ' },
  );

// Kiểm tra họ tên người nhận trước khi làm sạch để từ chối XSS/SQLi
const addressFullNameField = z
  .string()
  .trim()
  .min(2, 'Họ tên tối thiểu 2 ký tự')
  .max(100, 'Họ tên tối đa 100 ký tự')
  .refine(
    (val) => !SQLI_OR_XSS_DETECT.test(val) && SAFE_NAME_REGEX.test(val),
    { message: 'Họ và tên không hợp lệ hoặc chứa ký tự đặc biệt bị cấm' },
  );

// Kiểm tra số điện thoại người nhận đúng chuẩn Việt Nam
const addressPhoneField = z
  .string()
  .trim()
  .regex(VN_PHONE_REGEX, 'Số điện thoại không đúng định dạng (10 chữ số)');

// Kiểm tra địa chỉ trước khi sanitizeText để không lọt payload XSS/SQLi
const addressDetailField = z
  .string()
  .trim()
  .min(5, 'Địa chỉ tối thiểu 5 ký tự')
  .max(250, 'Địa chỉ tối đa 250 ký tự')
  .refine(
    (val) => !SQLI_OR_XSS_DETECT.test(val) && SAFE_ADDRESS_REGEX.test(val),
    { message: 'Địa chỉ chứa ký tự không hợp lệ hoặc chứa mã độc' },
  )
  .transform(sanitizeText);

// Schema thêm mới một địa chỉ giao hàng vào sổ địa chỉ cá nhân
export const createAddressSchema = z
  .object({
    label: addressLabelField.optional().default(''),
    fullName: addressFullNameField,
    phone: addressPhoneField,
    address: addressDetailField,
    isDefault: z.boolean().optional().default(false),
  })
  .strict();

// Schema cập nhật một phần thông tin địa chỉ giao hàng đã lưu
export const updateAddressSchema = z
  .object({
    label: addressLabelField.optional(),
    fullName: addressFullNameField.optional(),
    phone: addressPhoneField.optional(),
    address: addressDetailField.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.label !== undefined ||
      data.fullName !== undefined ||
      data.phone !== undefined ||
      data.address !== undefined ||
      data.isDefault !== undefined,
    'Cần cập nhật ít nhất một trường',
  );
