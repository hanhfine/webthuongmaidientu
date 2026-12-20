// Dịch vụ quản lý hội thoại trợ lý AI lưu trên MongoDB (CRUD, phân trang, hydrate sản phẩm tươi)
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { ChatConversation } from '../models/ChatConversation.js';
import { ChatTurn } from '../models/ChatTurn.js';
import { findAssistantSnapshotsByIds } from './productService.js';
import { buildProductCard, compareProducts } from '../lib/catalogAssistant.js';
import { encodeChatCursor } from '../validators/chatValidator.js';
import { AppError } from '../lib/errors.js';
import { toObjectId } from '../lib/ids.js';

const OBJECT_ID_REGEX = /^[0-9a-f]{24}$/i;
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]+/g;
const MS_PER_DAY = 86_400_000;

// Tính mã băm SHA-256 ổn định của đầu vào để kiểm tra idempotency (không log, không trả FE)
export function computeInputHash({ text, page, version }) {
  const normalizedPage = page
    ? {
        kind: page.kind ?? 'other',
        productId: page.productId ?? null,
      }
    : null;
  const canonical = JSON.stringify({
    page: normalizedPage,
    text: String(text || '').trim(),
    version: version ?? null,
  });
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

// Làm sạch câu hỏi lưu trữ: chỉ loại ký tự điều khiển, giữ nguyên toán tử như "< 15tr và > 10tr"
export function sanitizeStoredInput(text) {
  if (typeof text !== 'string') return '';
  return text.replace(CONTROL_CHAR_REGEX, ' ').trim().slice(0, 1000);
}

// Tạo tiêu đề hội thoại ngắn gọn từ câu hỏi đầu tiên (tối đa 80 ký tự)
export function sanitizeTitle(text) {
  if (typeof text !== 'string') return 'Cuộc trò chuyện mới';
  const cleaned = text.replace(CONTROL_CHAR_REGEX, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Cuộc trò chuyện mới';
  return cleaned.length > 80 ? `${cleaned.slice(0, 79).trimEnd()}…` : cleaned;
}

// Tính thời điểm hết hạn mới dựa theo số ngày lưu trữ cấu hình
export function computeExpiresAt(now, retentionDays = 30) {
  const baseMs = now instanceof Date ? now.getTime() : Number(now);
  const days = Math.max(1, Number(retentionDays) || 30);
  return new Date(baseMs + days * MS_PER_DAY);
}

// Dựng thẻ placeholder an toàn cho sản phẩm đã bị xóa hoặc ngừng kinh doanh (không lộ giá/specs)
function buildUnavailableCard(productId, checkedAt) {
  return {
    productId: String(productId),
    available: false,
    unavailable: true,
    name: 'Sản phẩm không còn khả dụng',
    slug: '',
    brand: '',
    price: 0,
    image: null,
    ratingAvg: 0,
    ratingCount: 0,
    facts: [],
    specs: {},
    isTopPick: false,
    reason: '',
    checkedAt,
  };
}

// Hydrate danh sách lượt hội thoại với dữ liệu sản phẩm mới nhất từ DB bằng 1 truy vấn batch
export async function hydrateTurns(turns, checkedAt = new Date().toISOString()) {
  if (!Array.isArray(turns) || turns.length === 0) return [];

  const allIds = [];
  for (const turn of turns) {
    if (Array.isArray(turn.productIds)) {
      allIds.push(...turn.productIds);
    }
  }

  const snapshots = await findAssistantSnapshotsByIds(allIds);
  const productMap = new Map(snapshots.map((p) => [String(p._id), p]));

  return turns.map((turn) => {
    const productIds = Array.isArray(turn.productIds) ? turn.productIds : [];
    const template = turn.replyTemplate && typeof turn.replyTemplate === 'object' ? turn.replyTemplate : {};
    const reasons = template.reasons && typeof template.reasons === 'object' ? template.reasons : {};

    const cards = [];
    const activeProducts = [];
    for (const pid of productIds) {
      const product = productMap.get(String(pid));
      if (!product || product.isActive !== true) {
        cards.push(buildUnavailableCard(pid, checkedAt));
        continue;
      }
      activeProducts.push(product);
      cards.push(
        buildProductCard(product, {
          isTopPick: turn.topPickId === String(pid),
          reason: typeof reasons[pid] === 'string' ? reasons[pid] : '',
          checkedAt,
        }),
      );
    }

    // Dựng lại bảng so sánh khi lượt là compare và còn ít nhất 2 sản phẩm đang hoạt động
    let comparison = null;
    if (turn.intent === 'compare' && activeProducts.length >= 2) {
      comparison = compareProducts(activeProducts);
      if (comparison && typeof template.comparisonNote === 'string' && template.comparisonNote.trim()) {
        comparison.note = template.comparisonNote.trim();
      }
    }

    return {
      id: String(turn._id),
      requestId: turn.requestId,
      input: turn.input || '',
      intent: turn.intent,
      reply: typeof template.message === 'string' ? template.message : '',
      cards,
      comparison,
      cartPreview: null,
      action: null,
      degraded: Boolean(turn.degraded),
      createdAt: turn.createdAt instanceof Date ? turn.createdAt.toISOString() : String(turn.createdAt || ''),
      checkedAt,
    };
  });
}

// Tạo phiên hội thoại mới cho customer (yêu cầu CHAT_ENABLED=true)
export async function createConversation(ownerId, chatConfig) {
  if (!chatConfig?.enabled) {
    throw new AppError(503, 'CHAT_UNAVAILABLE', 'Trợ lý mua sắm hiện đang tạm tắt');
  }

  const now = new Date();
  const expiresAt = computeExpiresAt(now, chatConfig.retentionDays);
  const doc = await ChatConversation.create({
    ownerId: toObjectId(ownerId),
    title: 'Cuộc trò chuyện mới',
    filters: {},
    lastShownIds: [],
    turnCount: 0,
    version: 0,
    expiresAt,
  });

  return {
    id: String(doc._id),
    title: doc.title,
    version: doc.version,
    turnCount: doc.turnCount,
    expiresAt: doc.expiresAt.toISOString(),
  };
}

// Liệt kê các hội thoại còn hạn của customer (vẫn chạy khi CHAT_ENABLED=false)
export async function listConversations(ownerId, { cursor = null, limit = 20 } = {}) {
  const now = new Date();
  const filter = {
    ownerId: toObjectId(ownerId),
    expiresAt: { $gt: now },
  };

  if (cursor) {
    const cursorId = toObjectId(cursor.id);
    filter.$or = [
      { updatedAt: { $lt: cursor.t } },
      { updatedAt: cursor.t, _id: { $lt: cursorId } },
    ];
  }

  const docs = await ChatConversation.find(filter)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = docs.length > limit;
  const pageDocs = hasMore ? docs.slice(0, limit) : docs;
  const lastDoc = pageDocs[pageDocs.length - 1];
  const nextCursor = hasMore && lastDoc ? encodeChatCursor(lastDoc.updatedAt, lastDoc._id) : null;

  return {
    items: pageDocs.map((doc) => ({
      id: String(doc._id),
      title: doc.title,
      turnCount: doc.turnCount,
      version: doc.version,
      updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : String(doc.updatedAt),
      expiresAt: doc.expiresAt instanceof Date ? doc.expiresAt.toISOString() : String(doc.expiresAt),
    })),
    nextCursor,
  };
}

// Lấy chi tiết hội thoại và danh sách lượt đã hydrate (vẫn chạy khi CHAT_ENABLED=false)
export async function getConversation(ownerId, conversationId, { before = null, limit = 20 } = {}) {
  if (typeof conversationId !== 'string' || !OBJECT_ID_REGEX.test(conversationId)) {
    throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
  }

  const now = new Date();
  const ownerObjId = toObjectId(ownerId);
  const convObjId = toObjectId(conversationId);

  const conv = await ChatConversation.findOne({
    _id: convObjId,
    ownerId: ownerObjId,
    expiresAt: { $gt: now },
  }).lean();

  if (!conv) {
    throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
  }

  const turnFilter = {
    ownerId: ownerObjId,
    conversationId: convObjId,
  };

  if (before) {
    const beforeId = toObjectId(before.id);
    turnFilter.$or = [
      { createdAt: { $lt: before.t } },
      { createdAt: before.t, _id: { $lt: beforeId } },
    ];
  }

  // Tuyệt đối không chiếu inputHash ra ngoài
  const turnDocs = await ChatTurn.find(turnFilter)
    .select('-inputHash')
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = turnDocs.length > limit;
  const pageTurnDocs = hasMore ? turnDocs.slice(0, limit) : turnDocs;
  const oldestDoc = pageTurnDocs[pageTurnDocs.length - 1];
  const nextBefore = hasMore && oldestDoc ? encodeChatCursor(oldestDoc.createdAt, oldestDoc._id) : null;

  const checkedAt = now.toISOString();
  const turns = await hydrateTurns(pageTurnDocs, checkedAt);

  return {
    conversation: {
      id: String(conv._id),
      title: conv.title,
      filters: conv.filters || {},
      lastShownIds: Array.isArray(conv.lastShownIds) ? conv.lastShownIds : [],
      turnCount: conv.turnCount,
      version: conv.version,
      updatedAt: conv.updatedAt instanceof Date ? conv.updatedAt.toISOString() : String(conv.updatedAt),
      expiresAt: conv.expiresAt instanceof Date ? conv.expiresAt.toISOString() : String(conv.expiresAt),
    },
    turns,
    nextBefore,
  };
}

// Xóa hội thoại cùng toàn bộ các lượt trong một MongoDB transaction (vẫn chạy khi CHAT_ENABLED=false)
export async function deleteConversation(ownerId, conversationId) {
  if (typeof conversationId !== 'string' || !OBJECT_ID_REGEX.test(conversationId)) {
    throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
  }

  const ownerObjId = toObjectId(ownerId);
  const convObjId = toObjectId(conversationId);
  const session = await mongoose.startSession();

  try {
    let deleted = false;
    await session.withTransaction(async () => {
      const removed = await ChatConversation.findOneAndDelete(
        { _id: convObjId, ownerId: ownerObjId },
        { session },
      );
      if (!removed) {
        return;
      }
      await ChatTurn.deleteMany({ conversationId: convObjId, ownerId: ownerObjId }, { session });
      deleted = true;
    });

    if (!deleted) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
    }
  } finally {
    await session.endSession();
  }
}
