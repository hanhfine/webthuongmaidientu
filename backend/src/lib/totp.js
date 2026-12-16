// Tiện ích tạo và xác thực mã TOTP (Google Authenticator) theo chuẩn RFC 6238
import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

// Mã hóa buffer nhị phân sang chuỗi Base32 (RFC 4648, không padding)
function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';

  // Gom từng byte vào bộ đệm bit và trích từng nhóm 5 bit
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      const index = (value >>> (bits - 5)) & 31;
      output += BASE32_ALPHABET[index];
      bits -= 5;
    }
  }

  // Xử lý phần bit dư cuối cùng nếu còn
  if (bits > 0) {
    const index = (value << (5 - bits)) & 31;
    output += BASE32_ALPHABET[index];
  }

  return output;
}

// Giải mã chuỗi Base32 về Buffer để dùng làm khóa HMAC
function decodeBase32(input) {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];

  // Đọc từng ký tự Base32 và ghép lại thành từng byte 8 bit
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) {
      throw new Error('Invalid Base32 character in TOTP secret');
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

// Sinh khóa bí mật TOTP ngẫu nhiên 20 bytes dạng Base32
export function generateTotpSecret() {
  const randomBytes = crypto.randomBytes(20);
  return encodeBase32(randomBytes);
}

// Tính mã TOTP 6 chữ số tại một bộ đếm thời gian cụ thể
function computeTotpForCounter(secretBuffer, counter) {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac('sha1', secretBuffer).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binaryCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binaryCode % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

// Sinh mã TOTP hiện tại từ khóa bí mật Base32
export function generateTotpCode(secret, timeMs = Date.now()) {
  const secretBuffer = decodeBase32(secret);
  const counter = Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS);
  return computeTotpForCounter(secretBuffer, counter);
}

// Trả bước khớp của mã TOTP trong cửa sổ cho phép hoặc null.
export function verifyTotpCode(secret, code, { window = 1, timeMs = Date.now() } = {}) {
  const normalizedCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalizedCode) || !secret) {
    return null;
  }

  const secretBuffer = decodeBase32(secret);
  const currentCounter = Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS);
  const providedBuffer = Buffer.from(normalizedCode, 'utf8');

  // So sánh an toàn theo hằng thời gian trong cửa sổ lệch đồng hồ
  for (let delta = -window; delta <= window; delta += 1) {
    const candidateCounter = currentCounter + delta;
    if (candidateCounter < 0) continue;
    const expectedCode = computeTotpForCounter(secretBuffer, candidateCounter);
    const expectedBuffer = Buffer.from(expectedCode, 'utf8');
    if (crypto.timingSafeEqual(providedBuffer, expectedBuffer)) {
      return candidateCounter;
    }
  }

  return null;
}

// Tạo đường dẫn chuẩn otpauth:// để nhập vào ứng dụng Google Authenticator
export function buildOtpAuthUri({ issuer = 'TechStore', accountName, secret }) {
  const encodedIssuer = encodeURIComponent(issuer);
  const encodedAccount = encodeURIComponent(accountName);
  return `otpauth://totp/${encodedIssuer}:${encodedAccount}?secret=${secret}&issuer=${encodedIssuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}
