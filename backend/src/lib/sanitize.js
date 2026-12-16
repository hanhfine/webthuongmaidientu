/**
 * Utility for sanitizing and escaping text inputs against XSS attacks.
 */

const HTML_TAG_REGEX = /<[^>]*>/g;

export function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function stripHtml(str) {
  if (typeof str !== 'string') return str;
  return str.replace(HTML_TAG_REGEX, '').trim();
}

export function sanitizeText(str) {
  if (typeof str !== 'string') return str;
  return stripHtml(str);
}

// Chỉ nhận ảnh nội bộ có ObjectId hoặc URL HTTP(S) tuyệt đối.
export function isSafeUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (/^\/api\/images\/[0-9a-fA-F]{24}$/.test(trimmed)) return true;
  if (!/^https?:\/\/[^/\s\\]/i.test(trimmed) || /[\\\x00-\x1f\x7f]/.test(trimmed)) return false;

  // Xác nhận địa chỉ có máy chủ hợp lệ.
  try {
    const parsed = new URL(trimmed);
    // Không chấp nhận thông tin đăng nhập trong địa chỉ ảnh.
    if (parsed.username || parsed.password) return false;
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
}
