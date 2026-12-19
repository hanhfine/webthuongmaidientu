// Khung hội thoại chính của trợ lý mua sắm TechStore AI (hỗ trợ lịch sử 30 ngày cho customer)
'use client';

import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  Bot,
  X,
  Send,
  Square,
  MessageSquarePlus,
  History,
  AlertCircle,
  Sparkles,
  Info,
} from 'lucide-react';
import ProductSuggestion from './ProductSuggestion';
import ComparisonTable from './ComparisonTable';
import CartConfirmation from './CartConfirmation';
import OrderStatus from './OrderStatus';
import ConversationHistory from './ConversationHistory';

const DEFAULT_SUGGESTIONS = [
  'Điện thoại pin trâu dưới 15 triệu',
  'Laptop học tập và làm việc RAM 16GB',
  'Phụ kiện bán chạy còn hàng',
  'Đơn của tôi',
];

const MAX_CUSTOMER_TURNS = 100;

// Render cửa sổ trò chuyện, lịch sử hội thoại, tin nhắn, ô nhập liệu và các khối tương tác
export default function ChatPanel({
  user,
  assistant,
  onClose,
}) {
  const [draft, setDraft] = useState('');
  const scrollContainerRef = useRef(null);
  const listEndRef = useRef(null);
  const lastAssistantMsgRef = useRef(null);
  const inputRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const pendingPrependHeightRef = useRef(null);

  const {
    isCustomer,
    messages,
    loading,
    slowNotice,
    errorBanner,
    retryCountdown,
    chatDisabled,
    conversationId,
    turnCount,
    conversations,
    hasMoreConversations,
    conversationsLoading,
    conversationsLoadingMore,
    deletingConversationId,
    hasMoreTurns,
    loadingOlderTurns,
    historyViewOpen,
    cartPreview,
    cartPreviewRemainingSec,
    cartSubmitting,
    cartError,
    ordersState,
    pageProduct,
    sendMessage,
    stopRequest,
    openHistoryView,
    closeHistoryView,
    loadMoreConversations,
    openConversation,
    loadOlderTurns,
    removeConversation,
    openCartPreviewFromCard,
    dismissCartPreview,
    confirmCartPreview,
    loadMyOrders,
    resetConversation,
  } = assistant;

  const isTurnLimitReached = isCustomer && turnCount >= MAX_CUSTOMER_TURNS;
  const isInputLocked = retryCountdown > 0 || (isCustomer && (chatDisabled || isTurnLimitReached));

  // Focus vào ô nhập khi vừa mở khung trò chuyện hoặc thoát khỏi view lịch sử
  useEffect(() => {
    if (!historyViewOpen) {
      inputRef.current?.focus();
    }
  }, [historyViewOpen]);

  // Theo dõi vị trí cuộn để chỉ tự cuộn xuống cuối khi người dùng đang ở gần đáy (<= 80px)
  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceToBottom <= 80;
  };

  // Giữ nguyên vị trí cuộn sau khi chèn thêm tin nhắn cũ ở đầu danh sách
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (pendingPrependHeightRef.current !== null) {
      const prevHeight = pendingPrependHeightRef.current;
      pendingPrependHeightRef.current = null;
      const addedHeight = el.scrollHeight - prevHeight;
      if (addedHeight > 0) {
        el.scrollTop += addedHeight;
      }
      return;
    }
    if (isNearBottomRef.current) {
      const lastMsg = messages[messages.length - 1];
      const hasRichAssistantBlock =
        !loading &&
        lastMsg &&
        lastMsg.role !== 'user' &&
        ((Array.isArray(lastMsg.cards) && lastMsg.cards.length > 0) || Boolean(lastMsg.comparison));
      // Khi bot vừa trả về thẻ sản phẩm hoặc bảng so sánh, cuộn tới đầu câu trả lời để không bị khuất Top Pick
      if (hasRichAssistantBlock && lastAssistantMsgRef.current) {
        lastAssistantMsgRef.current.scrollIntoView({ behavior: 'auto', block: 'start' });
      } else {
        listEndRef.current?.scrollIntoView({ behavior: 'auto' });
      }
    }
  }, [messages, loading, slowNotice]);

  // Lưu chiều cao trước khi tải tin nhắn cũ hơn để giữ vị trí cuộn
  const handleLoadOlderTurns = () => {
    const el = scrollContainerRef.current;
    if (el) {
      pendingPrependHeightRef.current = el.scrollHeight;
    }
    loadOlderTurns();
  };

  // Gửi tin nhắn từ ô nhập liệu
  const handleSubmit = (e) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || loading || isInputLocked) return;
    setDraft('');
    sendMessage(trimmed);
  };

  // Xử lý Enter để gửi, Shift+Enter xuống dòng và chặn sự kiện khi đang gõ bộ gõ IME tiếng Việt
  const handleKeyDown = (e) => {
    if (e.nativeEvent?.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const canSend = draft.trim().length > 0 && !loading && !isInputLocked;

  return (
    <section
      role="dialog"
      aria-label="Trợ lý mua sắm TechStore"
      className="w-[calc(100vw-1.5rem)] sm:w-[390px] max-h-[75dvh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden"
    >
      {/* Thanh tiêu đề khung chat */}
      <header className="flex items-center justify-between gap-2 px-4 py-3 bg-brand-blue text-white shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold leading-tight truncate">Trợ lý TechStore</h2>
            <p className="text-[11px] text-blue-100 truncate">
              {historyViewOpen ? 'Lịch sử trò chuyện' : 'Tư vấn sản phẩm & so sánh cấu hình'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isCustomer && (
            <button
              type="button"
              onClick={historyViewOpen ? closeHistoryView : openHistoryView}
              title="Lịch sử trò chuyện"
              aria-label="Mở lịch sử trò chuyện"
              className={`p-1.5 rounded-lg transition-colors motion-reduce:transition-none ${
                historyViewOpen ? 'bg-white/25' : 'hover:bg-white/15'
              }`}
            >
              <History className="w-4 h-4" />
            </button>
          )}
          {(messages.length > 0 || conversationId) && (
            <button
              type="button"
              onClick={resetConversation}
              title="Cuộc trò chuyện mới"
              aria-label="Tạo cuộc trò chuyện mới"
              className="p-1.5 rounded-lg hover:bg-white/15 transition-colors motion-reduce:transition-none"
            >
              <MessageSquarePlus className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Thu nhỏ khung trợ lý"
            className="p-1.5 rounded-lg hover:bg-white/15 transition-colors motion-reduce:transition-none"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Chế độ xem danh sách lịch sử hội thoại cho customer */}
      {isCustomer && historyViewOpen ? (
        <ConversationHistory
          conversations={conversations}
          activeConversationId={conversationId}
          loading={conversationsLoading}
          loadingMore={conversationsLoadingMore}
          hasMore={hasMoreConversations}
          deletingId={deletingConversationId}
          chatDisabled={chatDisabled}
          onSelect={openConversation}
          onNewConversation={resetConversation}
          onDelete={removeConversation}
          onLoadMore={loadMoreConversations}
          onBack={closeHistoryView}
        />
      ) : (
        <>
          {/* Vùng hiển thị hội thoại với aria-live */}
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            aria-live="polite"
            className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-neutral-50/70 dark:bg-neutral-950/50 min-h-[260px]"
          >
            {/* Nút tải tin nhắn cũ hơn ở đầu danh sách */}
            {hasMoreTurns && (
              <div className="text-center">
                <button
                  type="button"
                  disabled={loadingOlderTurns}
                  onClick={handleLoadOlderTurns}
                  className="px-3 py-1 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-brand-blue hover:bg-blue-50 dark:hover:bg-blue-950/30 disabled:opacity-50 transition-colors motion-reduce:transition-none"
                >
                  {loadingOlderTurns ? 'Đang tải tin nhắn cũ...' : 'Tải tin nhắn cũ hơn'}
                </button>
              </div>
            )}

            {messages.length === 0 ? (
              <div className="space-y-3 py-2">
                <div className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-3 text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed">
                  Xin chào! Mình có thể giúp bạn tìm điện thoại, laptop, phụ kiện theo ngân sách, so sánh cấu hình hoặc chuẩn bị thêm sản phẩm vào giỏ hàng.
                </div>

                {/* Thông báo chính sách lưu lịch sử 30 ngày chỉ hiển thị cho customer */}
                {isCustomer && (
                  <div className="flex items-start gap-1.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/70 px-3 py-2 text-[11px] text-neutral-700 dark:text-neutral-300">
                    <Info className="w-3.5 h-3.5 text-brand-blue shrink-0 mt-0.5" />
                    <span>
                      Lịch sử trò chuyện của bạn được tự động lưu trong 30 ngày và có thể xóa bất cứ lúc nào trong mục Lịch sử.
                    </span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 px-0.5">
                    Gợi ý nhanh:
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {pageProduct?.productId && (
                      <button
                        type="button"
                        disabled={loading || isInputLocked}
                        onClick={() => sendMessage('Cho mình biết thông số nổi bật của mẫu đang xem')}
                        className="text-left inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-blue-50 dark:bg-blue-950/40 text-brand-blue dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50 transition-colors motion-reduce:transition-none"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          Hỏi về mẫu này{pageProduct.productName ? `: ${pageProduct.productName}` : ''}
                        </span>
                      </button>
                    )}

                    {DEFAULT_SUGGESTIONS.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        disabled={loading || isInputLocked}
                        onClick={() => sendMessage(suggestion)}
                        className="text-left px-3 py-2 rounded-xl text-xs bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700 hover:border-brand-blue hover:text-brand-blue disabled:opacity-50 transition-colors motion-reduce:transition-none"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const isLastAssistant = !isUser && idx === messages.length - 1;
                return (
                  <div
                    key={msg.id}
                    ref={isLastAssistant ? lastAssistantMsgRef : undefined}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                        isUser
                          ? 'bg-brand-blue text-white rounded-br-sm'
                          : 'bg-white dark:bg-neutral-900 text-neutral-800 dark:text-neutral-100 border border-neutral-200 dark:border-neutral-800 rounded-bl-sm'
                      }`}
                    >
                      {msg.text}
                      {!isUser && msg.degraded && (
                        <div className="mt-1.5 text-[10px] text-neutral-500 dark:text-neutral-400">
                          (Kết quả được xếp hạng tự động từ dữ liệu cửa hàng)
                        </div>
                      )}
                    </div>

                    {!isUser && msg.cards && msg.cards.length > 0 && (
                      <div className="w-full">
                        <ProductSuggestion
                          cards={msg.cards}
                          isHistory={Boolean(msg.isHistory)}
                          intent={msg.intent}
                          onAddToCart={openCartPreviewFromCard}
                        />
                      </div>
                    )}

                    {!isUser && msg.comparison && (
                      <div className="w-full">
                        <ComparisonTable comparison={msg.comparison} />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Trạng thái đang chờ phản hồi và nút Dừng */}
            {loading && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 px-3 py-2 text-xs text-neutral-600 dark:text-neutral-300">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-brand-blue animate-pulse motion-reduce:animate-none shrink-0" />
                  <span className="truncate">
                    {slowNotice ? 'Mình đang kiểm tra thông tin...' : 'Đang tìm kiếm gợi ý...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={stopRequest}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Dừng
                </button>
              </div>
            )}

            <div ref={listEndRef} />
          </div>

          {/* Khối hiển thị đơn hàng gần đây */}
          <OrderStatus user={user} ordersState={ordersState} onReload={loadMyOrders} />

          {/* Khối xác nhận thêm sản phẩm vào giỏ */}
          <CartConfirmation
            preview={cartPreview}
            remainingSec={cartPreviewRemainingSec}
            submitting={cartSubmitting}
            error={cartError}
            onConfirm={confirmCartPreview}
            onCancel={dismissCartPreview}
          />

          {/* Banner đạt giới hạn 100 lượt */}
          {isTurnLimitReached && (
            <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
              <span>Cuộc trò chuyện đã đạt giới hạn 100 lượt.</span>
              <button
                type="button"
                onClick={resetConversation}
                className="shrink-0 font-semibold text-brand-blue hover:underline"
              >
                Tạo cuộc mới
              </button>
            </div>
          )}

          {/* Banner trợ lý đang tạm tắt nhưng vẫn xem/xóa lịch sử */}
          {isCustomer && chatDisabled && (
            <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 px-2.5 py-1.5 text-[11px] text-neutral-700 dark:text-neutral-300">
              <span>Trợ lý đang tạm tắt. Bạn vẫn có thể xem hoặc xóa lịch sử.</span>
              <button
                type="button"
                onClick={openHistoryView}
                className="shrink-0 font-semibold text-brand-blue hover:underline"
              >
                Lịch sử
              </button>
            </div>
          )}

          {/* Thông báo lỗi hoặc đếm ngược giới hạn tần suất 429 */}
          {(errorBanner || retryCountdown > 0) && (
            <div className="mx-3 mb-2 flex items-start gap-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {errorBanner}
                {retryCountdown > 0 ? ` (Thử lại sau ${retryCountdown}s)` : ''}
              </span>
            </div>
          )}

          {/* Ô nhập liệu câu hỏi */}
          <form
            onSubmit={handleSubmit}
            className="p-2.5 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shrink-0"
          >
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                maxLength={1000}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isInputLocked}
                placeholder={
                  retryCountdown > 0
                    ? `Vui lòng chờ ${retryCountdown} giây...`
                    : isTurnLimitReached
                      ? 'Đã đạt giới hạn 100 lượt — hãy tạo cuộc trò chuyện mới'
                      : chatDisabled
                        ? 'Trợ lý tạm tắt...'
                        : 'Nhập nhu cầu của bạn... (Enter để gửi)'
                }
                aria-label="Nội dung câu hỏi cho trợ lý mua sắm"
                className="flex-1 resize-none rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-brand-blue/40 focus:border-brand-blue max-h-24 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!canSend}
                aria-label="Gửi tin nhắn"
                className="w-9 h-9 shrink-0 rounded-xl bg-brand-blue text-white flex items-center justify-center hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-1.5 text-[10px] text-neutral-400 text-center">
              Không chia sẻ số thẻ, mật khẩu hay mã OTP trong khung trò chuyện.
            </p>
          </form>
        </>
      )}
    </section>
  );
}
