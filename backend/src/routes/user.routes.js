import { Router } from 'express';
import * as c from '../controllers/userController.js';
import { requireAdmin } from '../middleware/auth.js';

const router = Router();
router.get('/admin/users', requireAdmin, c.list);
router.patch('/admin/users/:id/status', requireAdmin, c.setStatus);
// Đặt lại xác thực 2 bước (2FA) cho người dùng mất ứng dụng xác thực
router.post('/admin/users/:id/reset-2fa', requireAdmin, c.resetTwoFactor);
export default router;
