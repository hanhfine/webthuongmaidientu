import { AppError } from '../lib/errors.js';
import { verifyToken } from '../lib/auth.js';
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
  const user = await User.findById(payload.sub).select('role isActive');
  if (!user || !user.isActive) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
  req.user = { id: String(user._id), role: user.role };
  next();
}

export const requireRole = (role) => (req, res, next) => {
  if (req.user?.role !== role) throw new AppError(403, 'FORBIDDEN', 'Không có quyền truy cập');
  next();
};

export const requireAdmin = [authenticate, requireRole('admin')];

// Xác thực tùy chọn cho trợ lý mua sắm: cho phép khách chưa đăng nhập và chặn tài khoản quản trị
export async function optionalAuthenticate(req, res, next) {
  const cookies = req.cookies || {};
  const hasTokenCookie = Object.prototype.hasOwnProperty.call(cookies, 'token');
  if (!hasTokenCookie) {
    req.user = null;
    return next();
  }
  try {
    let authError = null;
    await authenticate(req, res, (err) => {
      authError = err || null;
    });
    if (authError) {
      return next(authError);
    }
    if (req.user?.role === 'admin') {
      return next(new AppError(403, 'FORBIDDEN', 'Tài khoản quản trị không sử dụng trợ lý mua sắm'));
    }
    return next();
  } catch (err) {
    return next(err);
  }
}
