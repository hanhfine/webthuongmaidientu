// Controller xử lý các endpoint trợ lý mua sắm AI và lịch sử hội thoại MongoDB
import { config } from '../config.js';
import { processChatMessage } from '../services/chatService.js';
import * as chatConversationService from '../services/chatConversationService.js';
import {
  chatMessageRequestSchema,
  getConversationQuerySchema,
  listConversationsQuerySchema,
} from '../validators/chatValidator.js';

// Nhận tin nhắn từ khách hoặc customer, validate bằng Zod và gọi chatService
export async function sendMessage(req, res, next) {
  const abortController = new AbortController();
  const handleClose = () => {
    if (!res.writableEnded) {
      abortController.abort(new Error('CLIENT_DISCONNECTED'));
    }
  };
  res.on('close', handleClose);

  try {
    const input = chatMessageRequestSchema.parse(req.body ?? {});
    const chatConfig = req.app.locals.chatConfig || config.chat;
    const chatAdapter = req.app.locals.chatAdapter || null;

    const result = await processChatMessage(input, {
      user: req.user || null,
      chatConfig,
      chatAdapter,
      signal: abortController.signal,
    });

    // Không ghi phản hồi nếu kết nối phía client đã đóng
    if (res.headersSent || res.writableEnded || res.destroyed) return;
    return res.status(200).json(result);
  } catch (err) {
    if (res.headersSent || res.writableEnded || res.destroyed) return;
    if (err?.retryAfterSec) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    return next(err);
  } finally {
    res.off('close', handleClose);
  }
}

// Tạo phiên hội thoại mới cho customer (POST /api/chat/conversations)
export async function createConversation(req, res, next) {
  try {
    const chatConfig = req.app.locals.chatConfig || config.chat;
    const result = await chatConversationService.createConversation(req.user.id, chatConfig);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
}

// Liệt kê các cuộc trò chuyện còn hạn của customer (GET /api/chat/conversations)
export async function listConversations(req, res, next) {
  try {
    const query = listConversationsQuerySchema.parse(req.query ?? {});
    const result = await chatConversationService.listConversations(req.user.id, query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

// Lấy chi tiết một cuộc trò chuyện và các lượt đã hydrate (GET /api/chat/conversations/:id)
export async function getConversation(req, res, next) {
  try {
    const query = getConversationQuerySchema.parse(req.query ?? {});
    const result = await chatConversationService.getConversation(req.user.id, req.params.id, query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

// Xóa một cuộc trò chuyện cùng toàn bộ lượt hỏi đáp (DELETE /api/chat/conversations/:id)
export async function deleteConversation(req, res, next) {
  try {
    await chatConversationService.deleteConversation(req.user.id, req.params.id);
    return res.status(204).end();
  } catch (err) {
    return next(err);
  }
}
