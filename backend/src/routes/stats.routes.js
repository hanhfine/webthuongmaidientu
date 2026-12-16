import { Router } from 'express';
import * as c from '../controllers/statsController.js';
import { requireAdmin } from '../middleware/auth.js';

const router = Router();
// Giới hạn thống kê tổng quan cho quản trị viên.
router.get('/admin/stats/overview', requireAdmin, c.overview);
router.get('/admin/stats/revenue', requireAdmin, c.revenue);
export default router;
