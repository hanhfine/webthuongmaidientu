import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    // Tăng phiên bản để thu hồi các phiên cũ khi đổi mật khẩu.
    tokenVersion: { type: Number, default: 0, min: 0, required: true, validate: Number.isSafeInteger },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    role: { type: String, enum: ['customer', 'admin'], default: 'customer' },
    isActive: { type: Boolean, default: true },
    // Trạng thái và khóa bí mật xác thực 2 bước (TOTP)
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, default: null },
    // Ghi bước thời gian vừa dùng với khóa hiện tại.
    twoFactorLastStep: { type: Number, default: null },
    twoFactorTempSecret: { type: String, default: null },
  },
  { timestamps: true },
);

export const User = mongoose.model('User', userSchema);
