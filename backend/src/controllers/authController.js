import * as authService from '../services/authService.js';
import {
  registerSchema,
  profileSchema,
  changePasswordSchema,
  setPasswordSchema,
  loginSchema,
  verifyTwoFactorSetupSchema,
  verifyTwoFactorLoginSchema,
  disableTwoFactorSchema,
  regenerateRecoveryCodesSchema,
  createAddressSchema,
  updateAddressSchema,
} from '../validators/auth.js';
import { config } from '../config.js';
import { isHttpsRequest } from '../middleware/security.js';
import {
  getGoogleConfig,
  isGoogleOAuthConfigured,
  sanitizeRedirectPath,
  resolveCallbackUrl,
  createOAuthTransaction,
  signOAuthStateToken,
  verifyOAuthStateToken,
  buildGoogleAuthUrl,
  exchangeAndVerifyGoogleCode,
} from '../lib/googleOAuth.js';
import { AppError } from '../lib/errors.js';

const GOOGLE_STATE_COOKIE = 'google_oauth_state';
const TWO_FACTOR_PENDING_COOKIE = 'two_factor_pending';

export function cookieOptionsFor(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(isHttpsRequest(req) || config.env === 'production'),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

// Tạo tùy chọn cookie ngắn hạn cho state OAuth Google
function googleStateCookieOptions(req) {
  return {
    ...cookieOptionsFor(req),
    path: '/api/auth/google',
    maxAge: 10 * 60 * 1000,
  };
}

// Tạo tùy chọn cookie ngắn hạn lưu phiên tạm 2FA sau callback Google
function twoFactorPendingCookieOptions(req) {
  return {
    ...cookieOptionsFor(req),
    path: '/api/auth',
    maxAge: 5 * 60 * 1000,
  };
}

// Ánh xạ mã lỗi nội bộ sang mã query an toàn hiển thị trên trang /login
function mapOAuthErrorCode(err) {
  if (err instanceof AppError) {
    if (err.code === 'ACCOUNT_LOCKED') return 'account_locked';
    if (err.code === 'GOOGLE_ACCOUNT_CONFLICT') return 'account_conflict';
    if (err.code === 'GOOGLE_EMAIL_UNVERIFIED') return 'email_unverified';
    if (err.code === 'GOOGLE_STATE_INVALID') return 'invalid_state';
  }
  return 'failed';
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
  res.clearCookie('token', { ...cookieOptionsFor(req), maxAge: undefined });
  if (req.cookies?.[TWO_FACTOR_PENDING_COOKIE]) {
    res.clearCookie(TWO_FACTOR_PENDING_COOKIE, { ...twoFactorPendingCookieOptions(req), maxAge: undefined });
  }
  res.status(204).end();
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

// Đặt mật khẩu lần đầu cho tài khoản tạo bằng Google OAuth
export async function setPassword(req, res) {
  const input = setPasswordSchema.parse(req.body);
  const { token, message } = await authService.setPassword(req.user, input);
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

// Endpoint xóa khóa thiết lập 2FA tạm khi người dùng bấm Hủy lúc đang quét QR
export async function cancelTwoFactorSetup(req, res) {
  const data = await authService.cancelTwoFactorSetup(req.user.id);
  res.json(data);
}

// Endpoint xác thực mã OTP đầu tiên để kích hoạt 2FA và trả về 8 mã dự phòng 1 lần
export async function verifyTwoFactorSetup(req, res) {
  const parsed = verifyTwoFactorSetupSchema.parse(req.body);
  const result = await authService.verifyTwoFactorSetup(req.user.id, parsed);
  res.json(result);
}

// Endpoint đọc phiên 2FA đang chờ từ cookie HttpOnly sau khi đăng nhập Google
export async function getPendingTwoFactor(req, res) {
  const pendingToken = req.cookies?.[TWO_FACTOR_PENDING_COOKIE];
  if (!pendingToken) {
    throw new AppError(401, 'INVALID_TWO_FACTOR_SESSION', 'Không có phiên xác thực 2FA đang chờ');
  }
  try {
    const info = await authService.getPendingTwoFactorInfo(pendingToken);
    res.json(info);
  } catch (err) {
    res.clearCookie(TWO_FACTOR_PENDING_COOKIE, { ...twoFactorPendingCookieOptions(req), maxAge: undefined });
    throw err;
  }
}

// Endpoint hủy phiên tạm 2FA khi người dùng chọn quay lại màn hình đăng nhập
export function cancelPendingTwoFactor(req, res) {
  res.clearCookie(TWO_FACTOR_PENDING_COOKIE, { ...twoFactorPendingCookieOptions(req), maxAge: undefined });
  res.status(204).end();
}

// Endpoint xác thực mã 2FA bước 2 khi đăng nhập và cấp cookie phiên chính
export async function verifyTwoFactorLogin(req, res) {
  const parsed = verifyTwoFactorLoginSchema.parse(req.body);
  const { user, token } = await authService.verifyTwoFactorLogin(parsed);
  // Đặt cookie token trước rồi mới xóa cookie phiên tạm (nếu có) để giữ đúng thứ tự Set-Cookie
  res.cookie('token', token, cookieOptionsFor(req));
  if (req.cookies?.[TWO_FACTOR_PENDING_COOKIE]) {
    res.clearCookie(TWO_FACTOR_PENDING_COOKIE, { ...twoFactorPendingCookieOptions(req), maxAge: undefined });
  }
  res.json(user);
}

// Endpoint tắt 2FA cho tài khoản đang đăng nhập
export async function disableTwoFactor(req, res) {
  const parsed = disableTwoFactorSchema.parse(req.body);
  const user = await authService.disableTwoFactor(req.user.id, parsed);
  res.json(user);
}

// Endpoint tạo lại bộ 8 mã dự phòng 2FA mới (vô hiệu hóa bộ cũ)
export async function regenerateRecoveryCodes(req, res) {
  const parsed = regenerateRecoveryCodesSchema.parse(req.body);
  const result = await authService.regenerateRecoveryCodes(req.user.id, parsed);
  res.json(result);
}

// Endpoint khởi tạo chuyển hướng sang Google OAuth 2.0 với PKCE và cookie state HttpOnly
export async function startGoogleOAuth(req, res) {
  const googleCfg = getGoogleConfig(req);
  if (!isGoogleOAuthConfigured(googleCfg)) {
    return res.redirect('/login?oauthError=not_configured');
  }

  const redirectPath = sanitizeRedirectPath(req.query.redirect);
  const { state, nonce, codeVerifier, codeChallenge } = createOAuthTransaction();
  const stateToken = await signOAuthStateToken({ state, nonce, codeVerifier, redirectPath });
  const callbackUrl = resolveCallbackUrl(req, googleCfg);
  const authUrl = buildGoogleAuthUrl({
    clientId: googleCfg.clientId,
    redirectUri: callbackUrl,
    state,
    nonce,
    codeChallenge,
  });

  res.cookie(GOOGLE_STATE_COOKIE, stateToken, googleStateCookieOptions(req));
  return res.redirect(authUrl);
}

// Endpoint nhận callback từ Google OAuth, xác thực id_token và đăng nhập hoặc chuyển sang bước 2FA
export async function googleOAuthCallback(req, res) {
  const clearStateOpts = { ...googleStateCookieOptions(req), maxAge: undefined };
  const stateCookie = req.cookies?.[GOOGLE_STATE_COOKIE];
  res.clearCookie(GOOGLE_STATE_COOKIE, clearStateOpts);

  const googleCfg = getGoogleConfig(req);
  if (!isGoogleOAuthConfigured(googleCfg)) {
    return res.redirect('/login?oauthError=not_configured');
  }

  if (req.query.error) {
    const errorCode = req.query.error === 'access_denied' ? 'cancelled' : 'failed';
    return res.redirect(`/login?oauthError=${errorCode}`);
  }

  const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
  const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
  if (!code || !state || !stateCookie) {
    return res.redirect('/login?oauthError=invalid_state');
  }

  let statePayload;
  try {
    statePayload = await verifyOAuthStateToken(stateCookie);
  } catch {
    return res.redirect('/login?oauthError=invalid_state');
  }

  if (!statePayload?.state || statePayload.state !== state) {
    return res.redirect('/login?oauthError=invalid_state');
  }

  const safeRedirect = sanitizeRedirectPath(statePayload.redirectPath);
  const callbackUrl = resolveCallbackUrl(req, googleCfg);
  const exchangeFn = req.app?.locals?.googleOAuthAdapter?.exchangeAndVerifyGoogleCode || exchangeAndVerifyGoogleCode;

  try {
    const googleProfile = await exchangeFn({
      code,
      codeVerifier: statePayload.codeVerifier,
      redirectUri: callbackUrl,
      clientId: googleCfg.clientId,
      clientSecret: googleCfg.clientSecret,
      expectedNonce: statePayload.nonce,
    });

    const result = await authService.loginOrLinkWithGoogle(googleProfile);
    if (result.requiresTwoFactor) {
      res.cookie(TWO_FACTOR_PENDING_COOKIE, result.tempToken, twoFactorPendingCookieOptions(req));
      const params = new URLSearchParams({ twoFactor: 'google' });
      if (safeRedirect !== '/') {
        params.set('redirect', safeRedirect);
      }
      return res.redirect(`/login?${params.toString()}`);
    }

    res.cookie('token', result.token, cookieOptionsFor(req));
    if (req.cookies?.[TWO_FACTOR_PENDING_COOKIE]) {
      res.clearCookie(TWO_FACTOR_PENDING_COOKIE, { ...twoFactorPendingCookieOptions(req), maxAge: undefined });
    }
    const destination = result.user.role === 'admin' ? '/admin' : safeRedirect;
    return res.redirect(destination);
  } catch (err) {
    return res.redirect(`/login?oauthError=${mapOAuthErrorCode(err)}`);
  }
}

// Endpoint thêm mới địa chỉ giao hàng vào sổ địa chỉ cá nhân
export async function addAddress(req, res) {
  const parsed = createAddressSchema.parse(req.body);
  const user = await authService.addAddress(req.user.id, parsed);
  res.status(201).json(user);
}

// Endpoint cập nhật một địa chỉ giao hàng đã lưu
export async function updateAddress(req, res) {
  const parsed = updateAddressSchema.parse(req.body);
  const user = await authService.updateAddress(req.user.id, req.params.addressId, parsed);
  res.json(user);
}

// Endpoint xóa một địa chỉ giao hàng khỏi sổ địa chỉ cá nhân
export async function deleteAddress(req, res) {
  const user = await authService.deleteAddress(req.user.id, req.params.addressId);
  res.json(user);
}

// Endpoint đặt một địa chỉ giao hàng làm mặc định
export async function setDefaultAddress(req, res) {
  const user = await authService.setDefaultAddress(req.user.id, req.params.addressId);
  res.json(user);
}
