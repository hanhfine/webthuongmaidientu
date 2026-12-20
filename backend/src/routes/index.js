import { Router } from 'express';
import { config } from '../config.js';
import { getGoogleConfig, isGoogleOAuthConfigured } from '../lib/googleOAuth.js';
import authRoutes from './auth.routes.js';
import cartRoutes from './cart.routes.js';
import categoryRoutes from './category.routes.js';
import imageRoutes from './image.routes.js';
import orderRoutes from './order.routes.js';
import paymentRoutes from './payment.routes.js';
import productRoutes from './product.routes.js';
import promotionRoutes from './promotion.routes.js';
import reviewRoutes from './review.routes.js';
import userRoutes from './user.routes.js';
import statsRoutes from './stats.routes.js';
import chatRoutes from './chat.routes.js';

const router = Router();

router.get('/health', (req, res) => res.json({ ok: true }));
// Trả về cấu hình công khai cho FE (gồm trạng thái bật/tắt đăng nhập Google OAuth)
router.get('/config', (req, res) => res.json({
  shippingFee: config.shippingFee,
  bank: config.bank,
  googleOAuthEnabled: isGoogleOAuthConfigured(getGoogleConfig(req)),
}));
router.use(authRoutes);
router.use(categoryRoutes);
router.use(imageRoutes);
router.use(productRoutes);
router.use(cartRoutes);
router.use(promotionRoutes);
router.use(orderRoutes);
router.use(paymentRoutes);
router.use(reviewRoutes);
router.use(userRoutes);
router.use(statsRoutes);
router.use(chatRoutes);

export default router;
