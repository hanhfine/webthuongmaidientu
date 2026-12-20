// Tiện ích sinh, chuẩn hóa và băm mã dự phòng 2FA dùng một lần
import crypto from 'node:crypto';

export const RECOVERY_CODE_COUNT = 8;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_SEGMENT_LENGTH = 5;
const RECOVERY_RAW_LENGTH = RECOVERY_SEGMENT_LENGTH * 2;
const NORMALIZED_RECOVERY_REGEX = new RegExp(`^[${RECOVERY_ALPHABET}]{${RECOVERY_RAW_LENGTH}}$`);

// Sinh một chuỗi mã dự phòng ngẫu nhiên dạng XXXXX-XXXXX bằng crypto.randomBytes
function createSingleRecoveryCode() {
  const bytes = crypto.randomBytes(RECOVERY_RAW_LENGTH);
  let raw = '';

  // Ánh xạ đều từng byte (32 ký tự là lũy thừa của 2 nên không lệch modulo)
  for (let i = 0; i < RECOVERY_RAW_LENGTH; i += 1) {
    const index = bytes[i] & 31;
    raw += RECOVERY_ALPHABET[index];
  }

  const firstPart = raw.slice(0, RECOVERY_SEGMENT_LENGTH);
  const secondPart = raw.slice(RECOVERY_SEGMENT_LENGTH);
  return `${firstPart}-${secondPart}`;
}

// Chuẩn hóa mã dự phòng người dùng nhập (bỏ dấu gạch nối, khoảng trắng, viết hoa)
export function normalizeRecoveryCode(rawCode) {
  const cleaned = String(rawCode || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '');
  if (!NORMALIZED_RECOVERY_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned;
}

// Băm mã dự phòng bằng SHA-256 gắn userId để lưu an toàn và thu hồi nguyên tử
export function hashRecoveryCode(userId, rawCode) {
  const normalized = normalizeRecoveryCode(rawCode);
  if (!normalized || !userId) {
    return null;
  }
  return crypto
    .createHash('sha256')
    .update(`${String(userId)}:${normalized}`, 'utf8')
    .digest('hex');
}

// Sinh trọn bộ 8 mã dự phòng nguyên bản (trả về 1 lần) kèm danh sách hash lưu DB
export function generateRecoveryCodes(userId) {
  const plainSet = new Set();

  // Đảm bảo tất cả 8 mã đều duy nhất
  while (plainSet.size < RECOVERY_CODE_COUNT) {
    plainSet.add(createSingleRecoveryCode());
  }

  const plainCodes = Array.from(plainSet);
  const hashedCodes = plainCodes.map((code) => hashRecoveryCode(userId, code));
  return { plainCodes, hashedCodes };
}
