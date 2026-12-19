// Worker dọn định kỳ các hội thoại trợ lý AI đã hết hạn bằng transaction an toàn
import mongoose from 'mongoose';
import { ChatConversation } from '../models/ChatConversation.js';
import { ChatTurn } from '../models/ChatTurn.js';
import { config } from '../config.js';

// Chạy một lượt dọn các hội thoại hết hạn (bỏ qua hội thoại vừa được gia hạn hoặc tăng version)
export async function runCleanupExpiredConversationsOnce({
  batchSize = config.chat.cleanupBatchSize,
  now = new Date(),
} = {}) {
  const safeBatch = Math.min(Math.max(Number(batchSize) || 100, 1), 500);
  const expiredDocs = await ChatConversation.find({ expiresAt: { $lte: now } })
    .select('_id version expiresAt')
    .sort({ expiresAt: 1 })
    .limit(safeBatch)
    .lean();

  let deletedConversations = 0;
  let deletedTurns = 0;

  for (const doc of expiredDocs) {
    const session = await mongoose.startSession();
    let txDeletedConv = 0;
    let txDeletedTurns = 0;
    try {
      await session.withTransaction(async () => {
        // Đặt lại biến đếm cục bộ mỗi lần MongoDB tự retry transient conflict
        txDeletedConv = 0;
        txDeletedTurns = 0;
        // Chỉ xóa khi đúng version và vẫn hết hạn để tránh xóa nhầm hội thoại vừa hoạt động lại
        const removed = await ChatConversation.findOneAndDelete(
          { _id: doc._id, version: doc.version, expiresAt: { $lte: now } },
          { session },
        );
        if (!removed) {
          return;
        }
        const turnRes = await ChatTurn.deleteMany({ conversationId: doc._id }, { session });
        txDeletedConv = 1;
        txDeletedTurns = Number(turnRes?.deletedCount || 0);
      });
      // Chỉ cộng dồn sau khi transaction đã commit thành công
      deletedConversations += txDeletedConv;
      deletedTurns += txDeletedTurns;
    } finally {
      await session.endSession();
    }
  }

  return { scanned: expiredDocs.length, deletedConversations, deletedTurns };
}

// Khởi động worker định kỳ dọn hội thoại hết hạn (chống chồng tick, chạy kể cả khi CHAT_ENABLED=false)
export function startChatCleanupWorker({
  intervalMs = config.chat.cleanupIntervalMs,
  batchSize = config.chat.cleanupBatchSize,
} = {}) {
  let isRunning = false;

  const tick = async () => {
    if (isRunning) return;
    isRunning = true;
    try {
      const result = await runCleanupExpiredConversationsOnce({ batchSize });
      if (result.deletedConversations > 0) {
        console.info('[chat-cleanup]', JSON.stringify(result));
      }
    } catch (err) {
      console.error('[chat-cleanup] failed:', err?.message || 'unknown_error');
    } finally {
      isRunning = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return () => {
    clearInterval(timer);
  };
}
