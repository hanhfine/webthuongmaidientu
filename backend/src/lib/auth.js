// Ký và xác thực phiên đăng nhập cùng phiên tạm 2FA.
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config.js';

const secret = () => new TextEncoder().encode(config.jwtSecret);

// Chỉ dữ liệu cũ thiếu phiên bản mới được mặc định bằng 0.
export function readTokenVersion(value = 0) {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

// Đối chiếu phiên bản đã ký với tài khoản hiện tại.
export function matchesVersion(payload, user) {
  const version = readTokenVersion(payload.tokenVersion);
  return version !== null && version === readTokenVersion(user.tokenVersion);
}

// Kiểm tra phiên bản trước khi tạo JWT.
function requireTokenVersion(user) {
  const version = readTokenVersion(user.tokenVersion);
  // Dừng ký nếu dữ liệu phiên bản không hợp lệ.
  if (version === null) {
    throw new TypeError('Invalid token version');
  }
  return version;
}

// Ký phiên chính tại thời điểm xác thực.
export async function signToken(user) {
  const tokenVersion = requireTokenVersion(user);
  return new SignJWT({ role: user.role, tokenVersion })
    .setSubject(String(user._id))
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('7d')
    .sign(secret());
}

export async function verifyToken(token) {
  const { payload } = await jwtVerify(token, secret());
  return payload;
}

// Ký phiên tạm cho bước xác thực 2FA.
export async function signTwoFactorTempToken(user) {
  const tokenVersion = requireTokenVersion(user);
  return new SignJWT({ role: user.role, purpose: '2fa', tokenVersion })
    .setSubject(String(user._id))
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('5m')
    .sign(secret());
}

// Xác thực token tạm thời của bước đăng nhập 2FA
export async function verifyTwoFactorTempToken(token) {
  const { payload } = await jwtVerify(token, secret());
  if (payload.purpose !== '2fa') {
    throw new Error('Invalid 2FA token purpose');
  }
  return payload;
}
