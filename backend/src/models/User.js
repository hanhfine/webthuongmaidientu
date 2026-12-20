import mongoose from 'mongoose';

// Schema lưu từng địa chỉ giao hàng trong sổ địa chỉ của người dùng
const addressSchema = new mongoose.Schema({
  label: { type: String, trim: true, default: '' },
  fullName: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  address: { type: String, required: true, trim: true },
  isDefault: { type: Boolean, default: false },
});

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Cho phép null với tài khoản tạo qua Google OAuth chưa đặt mật khẩu cục bộ
    passwordHash: { type: String, default: null },
    // Mã định danh duy nhất từ Google OAuth (sparse để cho phép nhiều tài khoản thường)
    googleId: { type: String, unique: true, sparse: true, default: undefined },
    // Tăng phiên bản để thu hồi các phiên cũ khi đổi mật khẩu.
    tokenVersion: { type: Number, default: 0, min: 0, required: true, validate: Number.isSafeInteger },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    // Sổ địa chỉ giao hàng đã lưu (giới hạn tối đa 5 địa chỉ ở tầng service)
    addresses: { type: [addressSchema], default: [] },
    role: { type: String, enum: ['customer', 'admin'], default: 'customer' },
    isActive: { type: Boolean, default: true },
    // Trạng thái và khóa bí mật xác thực 2 bước (TOTP)
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, default: null },
    // Ghi bước thời gian vừa dùng với khóa hiện tại.
    twoFactorLastStep: { type: Number, default: null },
    twoFactorTempSecret: { type: String, default: null },
    // Danh sách hash mã dự phòng dùng 1 lần để khôi phục khi mất ứng dụng xác thực
    twoFactorRecoveryCodes: { type: [String], default: [] },
  },
  { timestamps: true },
);

export const User = mongoose.model('User', userSchema);
