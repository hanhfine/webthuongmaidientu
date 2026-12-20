import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { AppError } from '../lib/errors.js';
import { signToken, signTwoFactorTempToken, verifyTwoFactorTempToken, matchesVersion, readTokenVersion } from '../lib/auth.js';
import { generateTotpSecret, verifyTotpCode, buildOtpAuthUri } from '../lib/totp.js';

export const toDTO = (u) => ({
  id: String(u._id),
  email: u.email,
  fullName: u.fullName,
  phone: u.phone,
  role: u.role,
  isActive: u.isActive,
  twoFactorEnabled: Boolean(u.twoFactorEnabled),
  createdAt: u.createdAt,
});

export async function register({ email, password, fullName, phone }) {
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const user = await User.create({ email, passwordHash, fullName, phone, role: 'customer' });
    return { user: toDTO(user), token: await signToken(user) };
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, 'EMAIL_TAKEN', 'Email đã được đăng ký');
    throw err;
  }
}

export async function login({ email, password }) {
  // Kiểm tra kiểu phiên bản gốc trước khi ký phiên.
  const user = await User.findOne({ email }).lean();
  if (!user || readTokenVersion(user.tokenVersion) === null || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
  }
  if (!user.isActive) throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');

  // Nếu tài khoản đã bật 2FA thì chỉ cấp token tạm để xác thực bước 2
  if (user.twoFactorEnabled && user.twoFactorSecret) {
    const tempToken = await signTwoFactorTempToken(user);
    return { requiresTwoFactor: true, tempToken };
  }

  return { requiresTwoFactor: false, user: toDTO(user), token: await signToken(user) };
}

// Chấp nhận tài khoản chưa có trường phiên bản ở lần đổi đầu tiên.
function versionFilter(version) {
  if (version === 0) {
    return { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] };
  }
  return { tokenVersion: version };
}

// Đổi mật khẩu và thu hồi các phiên trước đó trong cùng lần ghi.
export async function changePassword(session, { currentPassword, newPassword }) {
  const conflict = new AppError(409, 'PASSWORD_CHANGED', 'Tài khoản đã thay đổi, vui lòng đăng nhập lại');
  const user = await User.findById(session.id).select('passwordHash tokenVersion isActive').lean();
  if (!user?.isActive || !matchesVersion(session, user)) throw conflict;

  // Xác thực mật khẩu cũ và từ chối mật khẩu tương đương.
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Mật khẩu hiện tại không đúng');
  }
  if (await bcrypt.compare(newPassword, user.passwordHash)) {
    throw new AppError(400, 'PASSWORD_UNCHANGED', 'Mật khẩu mới phải khác mật khẩu hiện tại');
  }

  // Chỉ ghi khi mật khẩu và phiên đã xác thực vẫn còn hiệu lực.
  const passwordHash = await bcrypt.hash(newPassword, 10);
  const updated = await User.findOneAndUpdate(
    { _id: user._id, isActive: true, passwordHash: user.passwordHash, ...versionFilter(session.tokenVersion) },
    { $set: { passwordHash }, $inc: { tokenVersion: 1 } },
    { returnDocument: 'after', runValidators: true },
  );
  if (!updated) throw conflict;
  return { token: await signToken(updated), message: 'Đổi mật khẩu thành công' };
}

// Cập nhật từng trường được gửi của tài khoản hiện tại.
export async function updateProfile(userId, { fullName, phone }) {
  const fields = {};
  if (fullName !== undefined) fields.fullName = fullName;
  if (typeof phone === 'string') fields.phone = phone;

  // Xóa số chỉ khi có yêu cầu rõ ràng.
  const update = {};
  if (Object.keys(fields).length) update.$set = fields;
  if (phone === null) update.$unset = { phone: 1 };

  // Trả về hồ sơ ngay sau thay đổi.
  const user = await User.findOneAndUpdate(
    { _id: userId, isActive: true },
    update,
    { returnDocument: 'after', runValidators: true },
  );
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  return toDTO(user);
}

export async function getById(id) {
  const user = await User.findById(id);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  return toDTO(user);
}

// Khởi tạo khóa bí mật tạm thời để người dùng thêm vào Google Authenticator
export async function setupTwoFactor(userId) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (user.twoFactorEnabled) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'Tài khoản đã bật xác thực 2 bước');
  }

  const secret = generateTotpSecret();
  // Chỉ ghi khóa tạm khi tài khoản vẫn chưa bật 2FA.
  const result = await User.updateOne(
    { _id: userId, isActive: true, twoFactorEnabled: { $ne: true } },
    { $set: { twoFactorTempSecret: secret } },
  );
  if (!result.matchedCount) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'Không thể tiếp tục thiết lập 2FA');
  }

  const issuer = 'TechStore';
  const otpauthUrl = buildOtpAuthUri({ issuer, accountName: user.email, secret });
  return { secret, otpauthUrl, issuer, accountName: user.email };
}

// Chỉ ghi trạng thái nếu mã khớp và tài khoản vẫn thỏa điều kiện.
async function commitTotp(filter, matchedStep, changes, errorStatus) {
  const invalidCode = new AppError(errorStatus, 'INVALID_TWO_FACTOR_CODE', 'Mã xác thực 2FA không đúng hoặc đã hết hạn');
  if (matchedStep === null) throw invalidCode;

  // Ghi bước đã dùng và thay đổi trạng thái trong cùng một lệnh.
  const updated = await User.findOneAndUpdate(
    { ...filter, isActive: true },
    { $set: { ...changes, twoFactorLastStep: matchedStep } },
    { returnDocument: 'after' },
  );
  if (!updated) throw invalidCode;
  return updated;
}

// Chỉ nhận bước mới hơn của cùng khóa, kể cả với tài khoản chưa có field.
function activeTotpFilter(user, matchedStep) {
  return {
    _id: user._id,
    twoFactorEnabled: true,
    twoFactorSecret: user.twoFactorSecret,
    $or: [{ twoFactorLastStep: null }, { twoFactorLastStep: { $lt: matchedStep } }],
  };
}

// Xác thực mã 6 số đầu tiên và kích hoạt 2FA cho tài khoản
export async function verifyTwoFactorSetup(userId, { code }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorTempSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_INITIALIZED', 'Vui lòng tạo khóa thiết lập 2FA trước');
  }

  // Khóa mới bắt đầu lịch sử riêng bằng chính bước kích hoạt.
  const secret = user.twoFactorTempSecret;
  const matchedStep = verifyTotpCode(secret, code);
  const updated = await commitTotp(
    { _id: userId, twoFactorEnabled: { $ne: true }, twoFactorTempSecret: secret },
    matchedStep,
    { twoFactorSecret: secret, twoFactorTempSecret: null, twoFactorEnabled: true },
    400,
  );
  return toDTO(updated);
}

// Hoàn tất đăng nhập bước 2 bằng token tạm và mã 6 số TOTP
export async function verifyTwoFactorLogin({ tempToken, code }) {
  let payload;
  try {
    payload = await verifyTwoFactorTempToken(tempToken);
  } catch {
    throw new AppError(401, 'INVALID_TWO_FACTOR_SESSION', 'Phiên xác thực 2FA đã hết hạn, vui lòng đăng nhập lại');
  }

  const user = await User.findById(payload.sub).lean();
  if (!user || !user.isActive) {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản không khả dụng');
  }
  // Từ chối bước xác thực bắt đầu trước lần đổi mật khẩu.
  if (!matchesVersion(payload, user)) {
    throw new AppError(401, 'INVALID_TWO_FACTOR_SESSION', 'Vui lòng đăng nhập lại');
  }
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  // Chỉ cấp phiên sau khi lưu được bước đăng nhập.
  const matchedStep = verifyTotpCode(user.twoFactorSecret, code);
  // Kiểm tra lại phiên bản cùng lúc với ghi bước OTP.
  const version = readTokenVersion(payload.tokenVersion);
  const filter = { $and: [activeTotpFilter(user, matchedStep), versionFilter(version)] };
  const updated = await commitTotp(filter, matchedStep, {}, 401);
  return { user: toDTO(updated), token: await signToken(updated) };
}

// Tắt 2FA sau khi xác minh đúng mật khẩu và mã OTP hiện tại
export async function disableTwoFactor(userId, { password, code }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  const passwordMatched = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatched) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Mật khẩu không đúng');
  }

  // Kiểm tra lại hash và khóa trước khi tắt 2FA.
  const matchedStep = verifyTotpCode(user.twoFactorSecret, code);
  const updated = await commitTotp(
    { ...activeTotpFilter(user, matchedStep), passwordHash: user.passwordHash },
    matchedStep,
    { twoFactorEnabled: false, twoFactorSecret: null, twoFactorTempSecret: null },
    400,
  );
  return toDTO(updated);
}
