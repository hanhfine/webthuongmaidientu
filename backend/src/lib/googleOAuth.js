// Tiện ích Google OAuth 2.0 phía máy chủ (Authorization Code + PKCE + xác thực id_token qua JWKS)
import crypto from 'node:crypto';
import { SignJWT, jwtVerify, createRemoteJWKSet } from 'jose';
import { config } from '../config.js';
import { AppError } from './errors.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let cachedGoogleJwks = null;

// Khởi tạo lười bộ khóa công khai JWKS của Google để tái sử dụng giữa các lần đăng nhập
function getGoogleJwks() {
  if (!cachedGoogleJwks) {
    cachedGoogleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  }
  return cachedGoogleJwks;
}

// Lấy khóa ký nội bộ cho cookie state OAuth
function getStateSecret() {
  return new TextEncoder().encode(config.jwtSecret);
}

// Đọc cấu hình Google OAuth hiện hành (hỗ trợ ghi đè trong app.locals khi chạy test)
export function getGoogleConfig(req) {
  return req?.app?.locals?.googleOAuthConfig || config.google;
}

// Kiểm tra hệ thống đã cấu hình đủ Client ID và Client Secret của Google hay chưa
export function isGoogleOAuthConfigured(googleCfg) {
  return Boolean(googleCfg?.clientId && googleCfg?.clientSecret);
}

// Làm sạch đường dẫn redirect nội bộ để chống lỗ hổng Open Redirect
export function sanitizeRedirectPath(raw) {
  if (typeof raw !== 'string') {
    return '/';
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200 || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  if (/[\r\n\\]/.test(trimmed)) {
    return '/';
  }
  return trimmed;
}

// Xác định origin công khai an toàn của request dựa trên danh sách allowedOrigins
export function resolvePublicOrigin(req, googleCfg) {
  const allowed = Array.isArray(googleCfg?.allowedOrigins) ? googleCfg.allowedOrigins : [];
  const rawProto = req?.headers?.['x-forwarded-proto'];
  const proto = typeof rawProto === 'string'
    ? rawProto.split(',')[0].trim().toLowerCase()
    : (req?.secure ? 'https' : 'http');

  const rawHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
  const host = String(rawHost).split(',')[0].trim().toLowerCase();

  // Chỉ chấp nhận origin khớp đúng danh sách cho phép để chống Host header injection
  if (host) {
    const candidate = `${proto}://${host}`;
    const matched = allowed.find((origin) => origin.toLowerCase() === candidate);
    if (matched) {
      return matched;
    }
  }

  return allowed[0] || 'http://localhost:3000';
}

// Tính URL callback đầy đủ gửi cho Google OAuth
export function resolveCallbackUrl(req, googleCfg) {
  if (googleCfg?.callbackUrl) {
    return googleCfg.callbackUrl;
  }
  const origin = resolvePublicOrigin(req, googleCfg);
  return `${origin}/api/auth/google/callback`;
}

// Sinh bộ state, nonce và cặp PKCE S256 ngẫu nhiên cho một phiên đăng nhập Google
export function createOAuthTransaction() {
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { state, nonce, codeVerifier, codeChallenge };
}

// Ký JWT ngắn hạn (10 phút) lưu state, nonce, PKCE và redirect vào cookie HttpOnly
export async function signOAuthStateToken({ state, nonce, codeVerifier, redirectPath }) {
  return new SignJWT({
    purpose: 'google_oauth_state',
    state,
    nonce,
    codeVerifier,
    redirectPath,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('10m')
    .sign(getStateSecret());
}

// Xác thực JWT trạng thái OAuth từ cookie HttpOnly
export async function verifyOAuthStateToken(token) {
  const { payload } = await jwtVerify(token, getStateSecret());
  if (payload.purpose !== 'google_oauth_state') {
    throw new Error('Invalid OAuth state token purpose');
  }
  return payload;
}

// Tạo đường dẫn chuyển hướng người dùng sang màn hình chọn tài khoản Google
export function buildGoogleAuthUrl({ clientId, redirectUri, state, nonce, codeChallenge }) {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

// Đổi authorization code lấy id_token từ Google và xác thực chữ ký JWKS cùng nonce
export async function exchangeAndVerifyGoogleCode({
  code,
  codeVerifier,
  redirectUri,
  clientId,
  clientSecret,
  expectedNonce,
}) {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: codeVerifier,
  });

  // Gọi máy chủ token Google với thời gian chờ 10 giây
  let response;
  try {
    response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new AppError(502, 'GOOGLE_AUTH_FAILED', 'Không thể kết nối tới máy chủ xác thực Google');
  }

  let tokenData = null;
  try {
    tokenData = await response.json();
  } catch {
    tokenData = null;
  }

  if (!response.ok || !tokenData?.id_token) {
    throw new AppError(401, 'GOOGLE_AUTH_FAILED', 'Không thể xác thực mã ủy quyền từ Google');
  }

  // Xác thực chữ ký id_token bằng JWKS chính thức của Google
  let payload;
  try {
    const verified = await jwtVerify(tokenData.id_token, getGoogleJwks(), {
      issuer: GOOGLE_ISSUERS,
      audience: clientId,
    });
    payload = verified.payload;
  } catch {
    throw new AppError(401, 'GOOGLE_AUTH_FAILED', 'Token xác thực từ Google không hợp lệ');
  }

  if (!expectedNonce || payload.nonce !== expectedNonce) {
    throw new AppError(401, 'GOOGLE_STATE_INVALID', 'Phiên đăng nhập Google không khớp');
  }
  if (payload.email_verified !== true) {
    throw new AppError(403, 'GOOGLE_EMAIL_UNVERIFIED', 'Email Google chưa được xác minh');
  }

  const googleId = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const fullName = typeof payload.name === 'string' ? payload.name.trim() : '';

  if (!googleId || !email) {
    throw new AppError(401, 'GOOGLE_AUTH_FAILED', 'Thiếu thông tin định danh từ tài khoản Google');
  }

  return { googleId, email, fullName };
}
