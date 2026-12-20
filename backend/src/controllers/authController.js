import * as authService from '../services/authService.js';
import {
  registerSchema,
  profileSchema,
  changePasswordSchema,
  loginSchema,
  verifyTwoFactorSetupSchema,
  verifyTwoFactorLoginSchema,
  disableTwoFactorSchema,
} from '../validators/auth.js';
import { config } from '../config.js';
import { isHttpsRequest } from '../middleware/security.js';

export function cookieOptionsFor(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(isHttpsRequest(req) || config.env === 'production'),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

export async function register(req, res) {
  const { user, token } = await authService.register(registerSchema.parse(req.body));
  res.cookie('token', token, cookieOptionsFor(req)).status(201).json(user);
}

export async function login(req, res) {
  const result = await authService.login(loginSchema.parse(req.body));
  // Trả về yêu cầu nhập mã 2FA nếu tài khoản đã bật bảo mật 2 lớp
  if (result.requiresTwoFactor) {
    return res.json({ requiresTwoFactor: true, tempToken: result.tempToken });
  }
  return res.cookie('token', result.token, cookieOptionsFor(req)).json(result.user);
}

export function logout(req, res) {
  res.clearCookie('token', { ...cookieOptionsFor(req), maxAge: undefined }).status(204).end();
}

// Kiểm tra các trường hồ sơ được phép cập nhật.
export async function updateProfile(req, res) {
  const changes = profileSchema.parse(req.body);
  res.json(await authService.updateProfile(req.user.id, changes));
}

// Cấp cookie thay thế cho thiết bị vừa đổi mật khẩu.
export async function changePassword(req, res) {
  const input = changePasswordSchema.parse(req.body);
  const { token, message } = await authService.changePassword(req.user, input);
  res.cookie('token', token, cookieOptionsFor(req)).json({ message });
}

export async function me(req, res) {
  res.json(await authService.getById(req.user.id));
}

// Endpoint khởi tạo khóa thiết lập 2FA cho tài khoản đang đăng nhập
export async function setupTwoFactor(req, res) {
  const data = await authService.setupTwoFactor(req.user.id);
  res.json(data);
}

// Endpoint xác thực mã OTP đầu tiên để kích hoạt 2FA
export async function verifyTwoFactorSetup(req, res) {
  const parsed = verifyTwoFactorSetupSchema.parse(req.body);
  const user = await authService.verifyTwoFactorSetup(req.user.id, parsed);
  res.json(user);
}

// Endpoint xác thực mã 2FA bước 2 khi đăng nhập và cấp cookie phiên chính
export async function verifyTwoFactorLogin(req, res) {
  const parsed = verifyTwoFactorLoginSchema.parse(req.body);
  const { user, token } = await authService.verifyTwoFactorLogin(parsed);
  res.cookie('token', token, cookieOptionsFor(req)).json(user);
}

// Endpoint tắt 2FA cho tài khoản đang đăng nhập
export async function disableTwoFactor(req, res) {
  const parsed = disableTwoFactorSchema.parse(req.body);
  const user = await authService.disableTwoFactor(req.user.id, parsed);
  res.json(user);
}
