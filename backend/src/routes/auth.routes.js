import { Router } from 'express';
import * as c from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';

const router = Router();
router.post('/auth/register', c.register);
router.post('/auth/login', c.login);
router.post('/auth/logout', c.logout);
router.get('/auth/me', authenticate, c.me);
// Chỉ cập nhật hồ sơ của phiên đã xác thực.
router.patch('/auth/me', authenticate, c.updateProfile);
// Đổi mật khẩu hoặc đặt mật khẩu lần đầu cho tài khoản tạo qua Google
router.post('/auth/change-password', authenticate, c.changePassword);
router.post('/auth/set-password', authenticate, c.setPassword);
// Các endpoint quản lý, khôi phục và xác thực 2FA (TOTP & mã dự phòng)
router.post('/auth/2fa/setup', authenticate, c.setupTwoFactor);
router.post('/auth/2fa/cancel-setup', authenticate, c.cancelTwoFactorSetup);
router.post('/auth/2fa/verify-setup', authenticate, c.verifyTwoFactorSetup);
router.get('/auth/2fa/pending', c.getPendingTwoFactor);
router.post('/auth/2fa/cancel-login', c.cancelPendingTwoFactor);
router.post('/auth/2fa/verify-login', c.verifyTwoFactorLogin);
router.post('/auth/2fa/disable', authenticate, c.disableTwoFactor);
router.post('/auth/2fa/recovery-codes/regenerate', authenticate, c.regenerateRecoveryCodes);
// Các endpoint đăng nhập bằng Google OAuth 2.0 (Authorization Code + PKCE)
router.get('/auth/google', c.startGoogleOAuth);
router.get('/auth/google/callback', c.googleOAuthCallback);
// Các endpoint quản lý sổ địa chỉ giao hàng cá nhân
router.post('/auth/addresses', authenticate, c.addAddress);
router.patch('/auth/addresses/:addressId', authenticate, c.updateAddress);
router.delete('/auth/addresses/:addressId', authenticate, c.deleteAddress);
router.patch('/auth/addresses/:addressId/default', authenticate, c.setDefaultAddress);
export default router;
