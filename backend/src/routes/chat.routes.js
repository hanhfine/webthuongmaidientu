// Khai báo tuyến đường API cho trợ lý mua sắm AI và quản lý lịch sử hội thoại
import { Router } from 'express';
import { authenticate, optionalAuthenticate, requireRole } from '../middleware/auth.js';
import * as chatController from '../controllers/chatController.js';

const router = Router();

// Áp dụng limiter cô lập theo từng instance createApp() sau khi đã xác thực
function useChatLimiter(limiterName) {
  return (req, res, next) => {
    const limiter = req.app.locals.chatLimiters?.[limiterName];
    if (typeof limiter === 'function') {
      return limiter(req, res, next);
    }
    return next();
  };
}

const customerHistoryGuards = [authenticate, requireRole('customer'), useChatLimiter('historyLimiter')];

// Endpoint gửi tin nhắn trợ lý mua sắm (hỗ trợ khách và customer, chặn admin)
router.post('/chat/messages', optionalAuthenticate, useChatLimiter('messageLimiter'), chatController.sendMessage);

// Các endpoint quản lý lịch sử hội thoại chỉ dành cho customer
router.post('/chat/conversations', ...customerHistoryGuards, chatController.createConversation);
router.get('/chat/conversations', ...customerHistoryGuards, chatController.listConversations);
router.get('/chat/conversations/:id', ...customerHistoryGuards, chatController.getConversation);
router.delete('/chat/conversations/:id', ...customerHistoryGuards, chatController.deleteConversation);

export default router;
