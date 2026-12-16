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
// Đổi mật khẩu cho tài khoản đang đăng nhập.
router.post('/auth/change-password', authenticate, c.changePassword);
// Các endpoint quản lý và xác thực 2FA (TOTP)
router.post('/auth/2fa/setup', authenticate, c.setupTwoFactor);
router.post('/auth/2fa/verify-setup', authenticate, c.verifyTwoFactorSetup);
router.post('/auth/2fa/verify-login', c.verifyTwoFactorLogin);
router.post('/auth/2fa/disable', authenticate, c.disableTwoFactor);
export default router;
