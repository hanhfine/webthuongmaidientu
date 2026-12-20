import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { AppError } from '../lib/errors.js';
import { signToken, signTwoFactorTempToken, verifyTwoFactorTempToken, matchesVersion, readTokenVersion } from '../lib/auth.js';
import { generateTotpSecret, verifyTotpCode, buildOtpAuthUri } from '../lib/totp.js';
import { generateRecoveryCodes, hashRecoveryCode } from '../lib/recoveryCodes.js';
import { sanitizeText } from '../lib/sanitize.js';

// Số lượng địa chỉ giao hàng tối đa mỗi tài khoản được phép lưu
export const MAX_USER_ADDRESSES = 5;

// Chuẩn hóa danh sách địa chỉ subdocument sang DTO an toàn cho FE
function normalizeAddresses(addresses) {
  if (!Array.isArray(addresses)) {
    return [];
  }
  return addresses.map((item) => ({
    id: String(item._id),
    label: item.label || '',
    fullName: item.fullName,
    phone: item.phone,
    address: item.address,
    isDefault: Boolean(item.isDefault),
  }));
}

// Kiểm tra mã địa chỉ có phải ObjectId hợp lệ hay không
function assertValidAddressId(addressId) {
  if (!mongoose.Types.ObjectId.isValid(addressId)) {
    throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Không tìm thấy địa chỉ giao hàng');
  }
}

// Đảm bảo khi danh sách khác rỗng luôn có đúng một địa chỉ mặc định
function ensureSingleDefault(addresses, preferredId = null) {
  if (!addresses || addresses.length === 0) {
    return;
  }

  let chosenIndex = -1;
  if (preferredId !== null) {
    const preferredStr = String(preferredId);
    chosenIndex = addresses.findIndex((item) => String(item._id) === preferredStr);
  }
  if (chosenIndex === -1) {
    chosenIndex = addresses.findIndex((item) => Boolean(item.isDefault));
  }
  if (chosenIndex === -1) {
    chosenIndex = 0;
  }

  for (let i = 0; i < addresses.length; i += 1) {
    addresses[i].isDefault = i === chosenIndex;
  }
}

export const toDTO = (u) => ({
  id: String(u._id),
  email: u.email,
  fullName: u.fullName,
  phone: u.phone,
  addresses: normalizeAddresses(u.addresses),
  role: u.role,
  isActive: u.isActive,
  twoFactorEnabled: Boolean(u.twoFactorEnabled),
  hasPassword: Boolean(u.passwordHash),
  googleLinked: Boolean(u.googleId),
  recoveryCodesRemaining: Array.isArray(u.twoFactorRecoveryCodes) ? u.twoFactorRecoveryCodes.length : 0,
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
  // Kiểm tra kiểu phiên bản gốc và mật khẩu (tài khoản chỉ dùng Google chưa có passwordHash)
  const user = await User.findOne({ email }).lean();
  if (!user || !user.passwordHash || readTokenVersion(user.tokenVersion) === null || !(await bcrypt.compare(password, user.passwordHash))) {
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

  // Tài khoản tạo bằng Google chưa đặt mật khẩu cục bộ phải dùng luồng đặt mật khẩu mới
  if (!user.passwordHash) {
    throw new AppError(400, 'PASSWORD_NOT_SET', 'Tài khoản chưa có mật khẩu, vui lòng sử dụng chức năng đặt mật khẩu mới');
  }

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

// Đặt mật khẩu lần đầu cho tài khoản tạo qua Google OAuth (thu hồi phiên cũ cùng lúc)
export async function setPassword(session, { newPassword }) {
  const conflict = new AppError(409, 'PASSWORD_CHANGED', 'Tài khoản đã thay đổi, vui lòng đăng nhập lại');
  const user = await User.findById(session.id).select('passwordHash tokenVersion isActive').lean();
  if (!user?.isActive || !matchesVersion(session, user)) {
    throw conflict;
  }
  if (user.passwordHash) {
    throw new AppError(409, 'PASSWORD_ALREADY_SET', 'Tài khoản đã có mật khẩu, vui lòng dùng chức năng đổi mật khẩu');
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  const updated = await User.findOneAndUpdate(
    {
      $and: [
        { _id: user._id, isActive: true },
        { $or: [{ passwordHash: null }, { passwordHash: { $exists: false } }] },
        versionFilter(session.tokenVersion),
      ],
    },
    { $set: { passwordHash }, $inc: { tokenVersion: 1 } },
    { returnDocument: 'after', runValidators: true },
  );
  if (!updated) {
    throw new AppError(409, 'PASSWORD_ALREADY_SET', 'Tài khoản đã có mật khẩu hoặc phiên đã thay đổi');
  }
  return { token: await signToken(updated), message: 'Đặt mật khẩu thành công' };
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

// Xóa khóa tạm 2FA khi người dùng hủy dở bước quét mã QR
export async function cancelTwoFactorSetup(userId) {
  const user = await User.findById(userId).select('isActive twoFactorEnabled').lean();
  if (!user || !user.isActive) {
    throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  }
  if (!user.twoFactorEnabled) {
    await User.updateOne(
      { _id: userId, isActive: true, twoFactorEnabled: { $ne: true } },
      { $set: { twoFactorTempSecret: null } },
    );
  }
  return { cancelled: true };
}

// Tạo bộ lọc kiểm tra khớp hash mật khẩu hiện tại (hoặc cùng trạng thái chưa có mật khẩu)
function passwordStateFilter(user) {
  if (user.passwordHash) {
    return { passwordHash: user.passwordHash };
  }
  return { $or: [{ passwordHash: null }, { passwordHash: { $exists: false } }] };
}

// Xác thực mã 6 số đầu tiên, kích hoạt 2FA và cấp 8 mã dự phòng dùng 1 lần
export async function verifyTwoFactorSetup(userId, { code }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorTempSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_INITIALIZED', 'Vui lòng tạo khóa thiết lập 2FA trước');
  }

  // Khóa mới bắt đầu lịch sử riêng bằng chính bước kích hoạt và sinh 8 mã dự phòng
  const secret = user.twoFactorTempSecret;
  const matchedStep = verifyTotpCode(secret, code);
  const { plainCodes, hashedCodes } = generateRecoveryCodes(user._id);
  const updated = await commitTotp(
    { _id: userId, twoFactorEnabled: { $ne: true }, twoFactorTempSecret: secret },
    matchedStep,
    {
      twoFactorSecret: secret,
      twoFactorTempSecret: null,
      twoFactorEnabled: true,
      twoFactorRecoveryCodes: hashedCodes,
    },
    400,
  );
  return { ...toDTO(updated), recoveryCodes: plainCodes };
}

// Kiểm tra phiên tạm 2FA (dùng khi hoàn tất callback Google OAuth của tài khoản đã bật 2FA)
export async function getPendingTwoFactorInfo(tempToken) {
  let payload;
  try {
    payload = await verifyTwoFactorTempToken(tempToken);
  } catch {
    throw new AppError(401, 'INVALID_TWO_FACTOR_SESSION', 'Phiên xác thực 2FA đã hết hạn, vui lòng đăng nhập lại');
  }

  const user = await User.findById(payload.sub).select('email isActive tokenVersion twoFactorEnabled twoFactorSecret').lean();
  if (!user || !user.isActive) {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản không khả dụng');
  }
  if (!matchesVersion(payload, user)) {
    throw new AppError(401, 'INVALID_TWO_FACTOR_SESSION', 'Vui lòng đăng nhập lại');
  }
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  return { tempToken, email: user.email };
}

// Hoàn tất đăng nhập bước 2 bằng token tạm cùng mã 6 số TOTP hoặc một mã dự phòng
export async function verifyTwoFactorLogin({ tempToken, code, recoveryCode }) {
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

  const version = readTokenVersion(payload.tokenVersion);

  // Nhánh xác thực bằng mã dự phòng: thu hồi nguyên tử đúng 1 lần duy nhất
  if (recoveryCode) {
    const digest = hashRecoveryCode(user._id, recoveryCode);
    if (!digest) {
      throw new AppError(401, 'INVALID_TWO_FACTOR_CODE', 'Mã dự phòng không đúng hoặc đã được sử dụng');
    }
    const updated = await User.findOneAndUpdate(
      {
        $and: [
          { _id: user._id, isActive: true, twoFactorEnabled: true, twoFactorRecoveryCodes: digest },
          versionFilter(version),
        ],
      },
      { $pull: { twoFactorRecoveryCodes: digest } },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw new AppError(401, 'INVALID_TWO_FACTOR_CODE', 'Mã dự phòng không đúng hoặc đã được sử dụng');
    }
    return { user: toDTO(updated), token: await signToken(updated) };
  }

  // Chỉ cấp phiên sau khi lưu được bước đăng nhập TOTP.
  const matchedStep = verifyTotpCode(user.twoFactorSecret, code);
  // Kiểm tra lại phiên bản cùng lúc với ghi bước OTP.
  const filter = { $and: [activeTotpFilter(user, matchedStep), versionFilter(version)] };
  const updated = await commitTotp(filter, matchedStep, {}, 401);
  return { user: toDTO(updated), token: await signToken(updated) };
}

// Tắt 2FA sau khi xác minh mật khẩu (nếu tài khoản có mật khẩu) và mã OTP hoặc mã dự phòng
export async function disableTwoFactor(userId, { password, code, recoveryCode }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  // Tài khoản có mật khẩu cục bộ bắt buộc xác minh đúng mật khẩu hiện tại
  if (user.passwordHash) {
    if (!password || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Mật khẩu không đúng');
    }
  }

  const clearFields = {
    twoFactorEnabled: false,
    twoFactorSecret: null,
    twoFactorTempSecret: null,
    twoFactorRecoveryCodes: [],
  };
  const passGuard = passwordStateFilter(user);

  // Nhánh tắt 2FA bằng mã dự phòng khi mất ứng dụng xác thực
  if (recoveryCode) {
    const digest = hashRecoveryCode(user._id, recoveryCode);
    if (!digest) {
      throw new AppError(400, 'INVALID_TWO_FACTOR_CODE', 'Mã dự phòng không đúng hoặc đã được sử dụng');
    }
    const updated = await User.findOneAndUpdate(
      {
        $and: [
          { _id: user._id, isActive: true, twoFactorEnabled: true, twoFactorRecoveryCodes: digest },
          passGuard,
        ],
      },
      { $set: clearFields },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw new AppError(400, 'INVALID_TWO_FACTOR_CODE', 'Mã dự phòng không đúng hoặc đã được sử dụng');
    }
    return toDTO(updated);
  }

  // Kiểm tra lại hash mật khẩu và khóa TOTP trước khi tắt 2FA.
  const matchedStep = verifyTotpCode(user.twoFactorSecret, code);
  const updated = await commitTotp(
    { $and: [activeTotpFilter(user, matchedStep), passGuard] },
    matchedStep,
    clearFields,
    400,
  );
  return toDTO(updated);
}

// Tạo lại trọn bộ 8 mã dự phòng mới (vô hiệu hóa bộ cũ) sau khi xác minh mật khẩu và TOTP
export async function regenerateRecoveryCodes(userId, { password, code }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy người dùng');
  if (!user.twoFactorEnabled || !user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Tài khoản chưa bật xác thực 2 bước');
  }

  if (user.passwordHash) {
    if (!password || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Mật khẩu không đúng');
    }
  }

  const matchedStep = verifyTotpCode(user.twoFactorSecret, code);
  const { plainCodes, hashedCodes } = generateRecoveryCodes(user._id);
  const updated = await commitTotp(
    { $and: [activeTotpFilter(user, matchedStep), passwordStateFilter(user)] },
    matchedStep,
    { twoFactorRecoveryCodes: hashedCodes },
    400,
  );
  return { ...toDTO(updated), recoveryCodes: plainCodes };
}

// Đăng nhập hoặc tự động tạo/liên kết tài khoản từ thông tin đã xác thực của Google OAuth
export async function loginOrLinkWithGoogle({ googleId, email, fullName }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  let user = await User.findOne({ googleId });

  // Nếu chưa gắn googleId thì tìm theo email đã xác minh để liên kết hoặc tạo mới
  if (!user) {
    const existingByEmail = await User.findOne({ email: normalizedEmail });
    if (existingByEmail) {
      if (existingByEmail.googleId && existingByEmail.googleId !== googleId) {
        throw new AppError(409, 'GOOGLE_ACCOUNT_CONFLICT', 'Email này đã được liên kết với tài khoản Google khác');
      }
      user = await User.findOneAndUpdate(
        {
          _id: existingByEmail._id,
          $or: [{ googleId: { $exists: false } }, { googleId: null }, { googleId }],
        },
        { $set: { googleId } },
        { returnDocument: 'after' },
      );
      if (!user) {
        throw new AppError(409, 'GOOGLE_ACCOUNT_CONFLICT', 'Email này đã được liên kết với tài khoản Google khác');
      }
    } else {
      const cleanedName = sanitizeText(fullName || '').slice(0, 100);
      const fallbackName = normalizedEmail.split('@')[0].slice(0, 100) || 'Khách hàng';
      user = await User.create({
        email: normalizedEmail,
        googleId,
        passwordHash: null,
        fullName: cleanedName || fallbackName,
        role: 'customer',
        isActive: true,
      });
    }
  }

  if (!user.isActive) {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');
  }
  if (readTokenVersion(user.tokenVersion) === null) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Tài khoản không khả dụng');
  }

  // Tài khoản đã bật 2FA vẫn bắt buộc xác thực bước 2 sau khi đăng nhập Google
  if (user.twoFactorEnabled && user.twoFactorSecret) {
    const tempToken = await signTwoFactorTempToken(user);
    return { requiresTwoFactor: true, tempToken, email: user.email };
  }

  return { requiresTwoFactor: false, user: toDTO(user), token: await signToken(user) };
}

// Tìm tài khoản đang hoạt động để thao tác sổ địa chỉ giao hàng
async function findActiveUserForAddress(userId) {
  const user = await User.findOne({ _id: userId, isActive: true });
  if (!user) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ');
  }
  return user;
}

// Thêm một địa chỉ giao hàng mới vào sổ địa chỉ cá nhân (tối đa 5)
export async function addAddress(userId, input) {
  const user = await findActiveUserForAddress(userId);
  if (user.addresses.length >= MAX_USER_ADDRESSES) {
    throw new AppError(400, 'ADDRESS_LIMIT_REACHED', 'Bạn chỉ có thể lưu tối đa 5 địa chỉ giao hàng');
  }

  const isFirstAddress = user.addresses.length === 0;
  const shouldBeDefault = isFirstAddress || Boolean(input.isDefault);
  user.addresses.push({
    label: input.label || '',
    fullName: input.fullName,
    phone: input.phone,
    address: input.address,
    isDefault: shouldBeDefault,
  });

  const created = user.addresses[user.addresses.length - 1];
  ensureSingleDefault(user.addresses, shouldBeDefault ? created._id : null);
  await user.save();
  return toDTO(user);
}

// Cập nhật thông tin một địa chỉ đã lưu thuộc tài khoản hiện tại
export async function updateAddress(userId, addressId, input) {
  assertValidAddressId(addressId);
  const user = await findActiveUserForAddress(userId);
  const target = user.addresses.id(addressId);
  if (!target) {
    throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Không tìm thấy địa chỉ giao hàng');
  }

  if (input.label !== undefined) target.label = input.label;
  if (input.fullName !== undefined) target.fullName = input.fullName;
  if (input.phone !== undefined) target.phone = input.phone;
  if (input.address !== undefined) target.address = input.address;

  // Cập nhật cờ mặc định mà vẫn đảm bảo luôn có 1 địa chỉ mặc định nếu còn dữ liệu
  if (input.isDefault === true) {
    ensureSingleDefault(user.addresses, target._id);
  } else if (input.isDefault === false) {
    target.isDefault = false;
    const otherAddress = user.addresses.find((item) => String(item._id) !== String(target._id));
    if (otherAddress) {
      ensureSingleDefault(user.addresses, otherAddress._id);
    } else {
      ensureSingleDefault(user.addresses, target._id);
    }
  } else {
    ensureSingleDefault(user.addresses);
  }

  await user.save();
  return toDTO(user);
}

// Xóa một địa chỉ khỏi sổ địa chỉ và tự động đôn địa chỉ khác làm mặc định nếu cần
export async function deleteAddress(userId, addressId) {
  assertValidAddressId(addressId);
  const user = await findActiveUserForAddress(userId);
  const target = user.addresses.id(addressId);
  if (!target) {
    throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Không tìm thấy địa chỉ giao hàng');
  }

  const wasDefault = Boolean(target.isDefault);
  target.deleteOne();
  if (wasDefault && user.addresses.length > 0) {
    ensureSingleDefault(user.addresses, user.addresses[0]._id);
  }

  await user.save();
  return toDTO(user);
}

// Đặt một địa chỉ đã lưu làm địa chỉ giao hàng mặc định
export async function setDefaultAddress(userId, addressId) {
  assertValidAddressId(addressId);
  const user = await findActiveUserForAddress(userId);
  const target = user.addresses.id(addressId);
  if (!target) {
    throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Không tìm thấy địa chỉ giao hàng');
  }

  ensureSingleDefault(user.addresses, target._id);
  await user.save();
  return toDTO(user);
}
