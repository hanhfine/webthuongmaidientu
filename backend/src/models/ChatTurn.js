// Model lưu từng lượt hỏi đáp của hội thoại trợ lý AI (chống trùng theo conversationId + requestId)
import mongoose from 'mongoose';

const { Schema } = mongoose;

const chatTurnSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: 'ChatConversation', required: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestId: { type: String, required: true },
    inputHash: { type: String, required: true },
    input: { type: String, default: '', maxlength: 1000 },
    intent: { type: String, required: true },
    productIds: {
      type: [String],
      default: [],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length <= 3,
        message: 'productIds tối đa 3 phần tử',
      },
    },
    topPickId: { type: String, default: null },
    replyTemplate: {
      type: Schema.Types.Mixed,
      default: () => ({ message: '', reasons: {}, comparisonNote: null }),
    },
    degraded: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: false },
);

// Chỉ mục duy nhất đảm bảo idempotency theo (conversationId, requestId)
chatTurnSchema.index({ conversationId: 1, requestId: 1 }, { unique: true });
// Chỉ mục phục vụ phân trang ngược lượt hội thoại theo chủ sở hữu
chatTurnSchema.index({ ownerId: 1, conversationId: 1, createdAt: -1, _id: -1 });

export const ChatTurn = mongoose.model('ChatTurn', chatTurnSchema);
