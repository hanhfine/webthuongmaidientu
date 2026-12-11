import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { AppError } from '../lib/errors.js';
import { signToken, signTwoFactorTempToken, verifyTwoFactorTempToken } from '../lib/auth.js';
import { generateTotpSecret, verifyTotpCode, buildOtpAuthUri } from '../lib/totp.js';

export const toDTO = (u) => ({
  id: String(u._id),
  email: u.email,
  fullName: u.fullName,
  phone: u.phone,
  role: u.role,
  isActive: u.isActive,
  twoFactorEnabled: Boolean(u.twoFactorEnabled),
  createdAt: u.createdAt,
});

export async function register({ email, password, fullName, phone }) {
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const user = await User.create({ email, passwordHash, fullName, phone, role: 'customer' });
    return { user: toDTO(user), token: await signToken(user) };
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, 'EMAIL_TAKEN', 'Email đã được đăng ký');
    throw err;
  }
}

export async function login({ email, password }) {
  const user = await User.findOne({ email });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
  }
  if (!user.isActive) throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');

  // Nếu tài khoản đã bật 2FA thì chỉ cấp token tạm để xác thực bước 2
  if (user.twoFactorEnabled && user.twoFactorSecret) {
    const tempToken = await signTwoFactorTempToken(user);
    return { requiresTwoFactor: true, tempToken };
  }

  return { requiresTwoFactor: false, user: toDTO(user), token: await signToken(user) };
}

export async function getById(id) {
  const user = await User.findById(id);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  return toDTO(user);
}

// Khởi tạo khóa bí mật tạm thời để người dùng thêm vào Google Authenticator
export async function setupTwoFactor(userId) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (user.twoFactorEnabled) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'Tài khoản đã bật xác thực 2 bước');
  }

  const secret = generateTotpSecret();
  user.twoFactorTempSecret = secret;
  await user.save();

  const issuer = 'TechStore';
  const otpauthUrl = buildOtpAuthUri({ issuer, accountName: user.email, secret });
  return { secret, otpauthUrl, issuer, accountName: user.email };
}

// Xác thực mã 6 số đầu tiên và kích hoạt 2FA cho tài khoản
export async function verifyTwoFactorSetup(userId, { code }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorTempSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_INITIALIZED', 'Vui lòng tạo khóa thiết lập 2FA trước');
  }

  const isValid = verifyTotpCode(user.twoFactorTempSecret, code);
  if (!isValid) {
    throw new AppError(400, 'INVALID_TWO_FACTOR_CODE', 'Mã xác thực 2FA không đúng hoặc đã hết hạn');
  }

  user.twoFactorSecret = user.twoFactorTempSecret;
  user.twoFactorTempSecret = null;
  user.twoFactorEnabled = true;
  await user.save();

  return toDTO(user);
}

// Hoàn tất đăng nhập bước 2 bằng token tạm và mã 6 số TOTP
export async function verifyTwoFactorLogin({ tempToken, code }) {
  let payload;
  try {
    payload = await verifyTwoFactorTempToken(tempToken);
  } catch {
    throw new AppError(401, 'INVALID_TWO_FACTOR_SESSION', 'Phiên xác thực 2FA đã hết hạn, vui lòng đăng nhập lại');
  }

  const user = await User.findById(payload.sub);
  if (!user || !user.isActive) {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản không khả dụng');
  }
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  const isValid = verifyTotpCode(user.twoFactorSecret, code);
  if (!isValid) {
    throw new AppError(401, 'INVALID_TWO_FACTOR_CODE', 'Mã xác thực 2FA không đúng hoặc đã hết hạn');
  }

  return { user: toDTO(user), token: await signToken(user) };
}

// Tắt 2FA sau khi xác minh đúng mật khẩu và mã OTP hiện tại
export async function disableTwoFactor(userId, { password, code }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  const passwordMatched = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatched) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Mật khẩu không đúng');
  }

  const isValid = verifyTotpCode(user.twoFactorSecret, code);
  if (!isValid) {
    throw new AppError(400, 'INVALID_TWO_FACTOR_CODE', 'Mã xác thực 2FA không đúng hoặc đã hết hạn');
  }

  user.twoFactorEnabled = false;
  user.twoFactorSecret = null;
  user.twoFactorTempSecret = null;
  await user.save();

  return toDTO(user);
}
