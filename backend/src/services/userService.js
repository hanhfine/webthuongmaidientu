import { User } from '../models/User.js';
import { AppError } from '../lib/errors.js';
import { toObjectId } from '../lib/ids.js';
import { toDTO } from './authService.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function list({ q, page, pageSize }) {
  const filter = {};
  if (q) {
    const re = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ email: re }, { fullName: re }];
  }
  const [users, total] = await Promise.all([
    User.find(filter).sort('-createdAt').skip((page - 1) * pageSize).limit(pageSize),
    User.countDocuments(filter),
  ]);
  return { items: users.map(toDTO), total, page, pageSize };
}

export async function setStatus(actingAdminId, id, isActive) {
  const targetId = toObjectId(id);
  if (String(actingAdminId) === String(targetId)) {
    throw new AppError(400, 'CANNOT_LOCK_SELF', 'Không thể thay đổi trạng thái của chính bạn');
  }
  const user = await User.findByIdAndUpdate(targetId, { isActive }, { returnDocument: 'after' });
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  return toDTO(user);
}

// Quản trị viên đặt lại 2FA cho tài khoản khác khi người dùng mất ứng dụng xác thực
export async function resetTwoFactor(actingAdminId, id) {
  const targetId = toObjectId(id);
  if (String(actingAdminId) === String(targetId)) {
    throw new AppError(400, 'CANNOT_RESET_OWN_2FA', 'Không thể tự đặt lại 2FA của chính bạn qua trang quản trị');
  }

  const existing = await User.findById(targetId).select('twoFactorEnabled').lean();
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  }
  if (!existing.twoFactorEnabled) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản này chưa bật xác thực 2 bước');
  }

  // Tắt 2FA, xóa khóa và mã dự phòng, đồng thời tăng tokenVersion để hủy phiên 2FA cũ
  const updated = await User.findByIdAndUpdate(
    targetId,
    {
      $set: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorTempSecret: null,
        twoFactorRecoveryCodes: [],
      },
      $inc: { tokenVersion: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  }
  return toDTO(updated);
}
