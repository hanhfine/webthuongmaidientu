import { AppError } from '../lib/errors.js';
import { verifyToken, matchesVersion, readTokenVersion } from '../lib/auth.js';
import { User } from '../models/User.js';

export async function authenticate(req, res, next) {
  const token = req.cookies?.token;
  if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Cần đăng nhập');
  let payload;
  try { 
    payload = await verifyToken(token);
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
  // Chặn dùng token tạm thời của bước 2FA làm phiên đăng nhập chính
  if (payload.purpose === '2fa') {
    throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
  if (!/^[0-9a-f]{24}$/i.test(String(payload.sub || ''))) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
  // Đọc giá trị gốc để từ chối phiên đã thu hồi hoặc sai kiểu.
  const user = await User.findById(payload.sub).select('role isActive tokenVersion').lean();
  if (!user || !user.isActive || !matchesVersion(payload, user)) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
  req.user = { id: String(user._id), role: user.role, tokenVersion: readTokenVersion(payload.tokenVersion) };
  next();
}

export const requireRole = (role) => (req, res, next) => {
  if (req.user?.role !== role) throw new AppError(403, 'FORBIDDEN', 'Không có quyền truy cập');
  next();
};

export const requireAdmin = [authenticate, requireRole('admin')];
