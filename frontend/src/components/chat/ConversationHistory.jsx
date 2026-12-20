// Danh sách lịch sử hội thoại trợ lý AI dành riêng cho customer (xác nhận xóa inline)
'use client';

import { useState } from 'react';
import { MessageSquarePlus, Trash2, Clock, ArrowLeft, Loader2 } from 'lucide-react';
import { formatDate } from '@/lib/format';

// Hiển thị danh sách các cuộc trò chuyện đã lưu kèm phân trang và xóa inline
export default function ConversationHistory({
  conversations = [],
  activeConversationId,
  loading,
  loadingMore,
  hasMore,
  deletingId,
  chatDisabled,
  onSelect,
  onNewConversation,
  onDelete,
  onLoadMore,
  onBack,
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  return (
    <div className="flex-1 flex flex-col min-h-[260px] bg-neutral-50/70 dark:bg-neutral-950/50 overflow-hidden">
      {/* Thanh điều hướng nhỏ của chế độ xem lịch sử */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-brand-blue transition-colors motion-reduce:transition-none"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Quay lại
        </button>

        <button
          type="button"
          disabled={chatDisabled}
          onClick={onNewConversation}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-brand-blue text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
        >
          <MessageSquarePlus className="w-3.5 h-3.5" />
          Cuộc trò chuyện mới
        </button>
      </div>

      {/* Danh sách hội thoại */}
      <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2">
        {loading && conversations.length === 0 && (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
            <span>Đang tải lịch sử trò chuyện...</span>
          </div>
        )}

        {!loading && conversations.length === 0 && (
          <div className="py-10 px-4 text-center space-y-2">
            <p className="text-xs font-medium text-neutral-700 dark:text-neutral-200">
              Bạn chưa có cuộc trò chuyện nào được lưu.
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Các cuộc trò chuyện của bạn sẽ được lưu trong 30 ngày kể từ lượt gần nhất.
            </p>
          </div>
        )}

        {conversations.map((item) => {
          const isActive = item.id === activeConversationId;
          const isConfirming = confirmDeleteId === item.id;
          const isDeleting = deletingId === item.id;

          return (
            <div
              key={item.id}
              className={`rounded-xl border p-2.5 bg-white dark:bg-neutral-900 transition-colors motion-reduce:transition-none ${
                isActive
                  ? 'border-brand-blue ring-1 ring-brand-blue/25'
                  : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelect?.(item.id)}
                  className="flex-1 text-left min-w-0"
                >
                  <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 line-clamp-2 leading-snug">
                    {item.title || 'Cuộc trò chuyện mới'}
                  </p>
                  <div className="mt-1 flex items-center gap-2 text-[10px] text-neutral-500 dark:text-neutral-400">
                    <span>{item.turnCount || 0} lượt</span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5" />
                      {formatDate(item.updatedAt, true)}
                    </span>
                  </div>
                </button>

                {!isConfirming && (
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setConfirmDeleteId(item.id)}
                    aria-label={`Xóa cuộc trò chuyện ${item.title || ''}`}
                    className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 transition-colors motion-reduce:transition-none"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Khối xác nhận xóa inline thay cho window.confirm */}
              {isConfirming && (
                <div className="mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-rose-600 dark:text-rose-400 font-medium">Xóa cuộc trò chuyện này?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={async () => {
                        await onDelete?.(item.id);
                        setConfirmDeleteId(null);
                      }}
                      className="px-2 py-1 rounded-md bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-50"
                    >
                      {isDeleting ? 'Đang xóa...' : 'Xóa'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {hasMore && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="w-full py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-medium text-brand-blue hover:bg-blue-50 dark:hover:bg-blue-950/30 disabled:opacity-50 transition-colors motion-reduce:transition-none"
          >
            {loadingMore ? 'Đang tải thêm...' : 'Tải thêm cuộc trò chuyện cũ hơn'}
          </button>
        )}
      </div>
    </div>
  );
}
