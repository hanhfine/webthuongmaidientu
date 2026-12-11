import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config.js';

const secret = () => new TextEncoder().encode(config.jwtSecret);

export const signToken = (user) =>
  new SignJWT({ role: user.role })
    .setSubject(String(user._id))
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('7d')
    .sign(secret());

export async function verifyToken(token) {
  const { payload } = await jwtVerify(token, secret());
  return payload;
}

// Ký token tạm thời (hết hạn 5 phút) dùng riêng cho bước xác thực 2FA khi đăng nhập
export const signTwoFactorTempToken = (user) =>
  new SignJWT({ role: user.role, purpose: '2fa' })
    .setSubject(String(user._id))
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('5m')
    .sign(secret());

// Xác thực token tạm thời của bước đăng nhập 2FA
export async function verifyTwoFactorTempToken(token) {
  const { payload } = await jwtVerify(token, secret());
  if (payload.purpose !== '2fa') {
    throw new Error('Invalid 2FA token purpose');
  }
  return payload;
}
