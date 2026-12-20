// Model lưu phiên hội thoại trợ lý AI của khách hàng (dọn hạn bằng worker transaction, không dùng TTL index)
import mongoose from 'mongoose';

const { Schema } = mongoose;

const chatConversationSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, default: 'Cuộc trò chuyện mới', trim: true, maxlength: 80 },
    filters: { type: Schema.Types.Mixed, default: {} },
    lastShownIds: {
      type: [String],
      default: [],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length <= 3,
        message: 'lastShownIds tối đa 3 phần tử',
      },
    },
    turnCount: { type: Number, default: 0, min: 0, max: 100 },
    version: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, minimize: false },
);

// Chỉ mục phục vụ phân trang danh sách hội thoại theo chủ sở hữu
chatConversationSchema.index({ ownerId: 1, updatedAt: -1, _id: -1 });
// Chỉ mục thường phục vụ worker dọn hội thoại hết hạn (không dùng expireAfterSeconds)
chatConversationSchema.index({ expiresAt: 1 });

export const ChatConversation = mongoose.model('ChatConversation', chatConversationSchema);
