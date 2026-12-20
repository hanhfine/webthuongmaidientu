// Hook quản lý trạng thái hội thoại (stateless cho khách, lịch sử MongoDB T06 cho customer), hủy yêu cầu và xác nhận giỏ hàng
'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useCart } from '@/context/CartContext';
import { useChatPageContext } from '@/context/ChatPageContext';
import {
  sendChatMessage,
  fetchFreshProduct,
  fetchMyOrders,
  createConversation,
  listConversations,
  getConversation,
  deleteConversation,
} from '@/lib/chatApi';

const MAX_GUEST_TURNS = 10;
const MAX_GUEST_MESSAGES = MAX_GUEST_TURNS * 2;
const MAX_CUSTOMER_TURNS = 100;
const CART_PREVIEW_TTL_MS = 120_000;
const SLOW_NOTICE_DELAY_MS = 2_000;

// Tạo UUID v4 tương thích cả trình duyệt cũ và môi trường không có crypto.randomUUID
function generateRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Xác định loại trang hiện tại từ pathname cho payload page.kind
function detectPageKind(pathname, hasProductId) {
  if (hasProductId) return 'product';
  if (!pathname || pathname === '/') return 'home';
  if (pathname.startsWith('/products')) return 'catalog';
  if (pathname.startsWith('/cart')) return 'cart';
  if (pathname.startsWith('/orders')) return 'orders';
  return 'other';
}

// Chuyển danh sách turns (mới -> cũ từ API) thành cặp tin nhắn (cũ -> mới) đánh dấu isHistory
function turnsToHistoryMessages(turns = []) {
  const chronological = [...turns].reverse();
  const mapped = [];
  for (const turn of chronological) {
    mapped.push({
      id: `hu-${turn.id}`,
      role: 'user',
      text: turn.input || '',
      isHistory: true,
      createdAt: turn.createdAt,
    });
    mapped.push({
      id: `ha-${turn.id}`,
      role: 'assistant',
      text: turn.reply || '',
      cards: Array.isArray(turn.cards) ? turn.cards : [],
      comparison: turn.comparison || null,
      degraded: Boolean(turn.degraded),
      intent: turn.intent || 'search',
      isHistory: true,
      createdAt: turn.createdAt,
    });
  }
  return mapped;
}

// Hook chính điều phối trợ lý mua sắm AI cho cả khách và customer có lịch sử MongoDB
export function useChatAssistant() {
  const pathname = usePathname();
  const { user, isAdmin, isCustomer, refreshUser } = useAuth();
  const { cart, addToCart, refreshCart } = useCart();
  const { pageProduct } = useChatPageContext();

  const userIdentity = user?.id ? String(user.id) : null;

  const [messages, setMessages] = useState([]);
  const [guestContext, setGuestContext] = useState({ filters: {}, lastShownIds: [] });
  const [loading, setLoading] = useState(false);
  const [slowNotice, setSlowNotice] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [chatDisabled, setChatDisabled] = useState(false);

  // State lịch sử hội thoại MongoDB dành riêng cho customer (T06)
  const [conversationId, setConversationId] = useState(null);
  const [conversationVersion, setConversationVersion] = useState(0);
  const [turnCount, setTurnCount] = useState(0);
  const [conversations, setConversations] = useState([]);
  const [conversationsNextCursor, setConversationsNextCursor] = useState(null);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [conversationsLoadingMore, setConversationsLoadingMore] = useState(false);
  const [deletingConversationId, setDeletingConversationId] = useState(null);
  const [turnsNextBefore, setTurnsNextBefore] = useState(null);
  const [loadingOlderTurns, setLoadingOlderTurns] = useState(false);
  const [historyViewOpen, setHistoryViewOpen] = useState(false);

  const [cartPreview, setCartPreview] = useState(null);
  const [cartPreviewRemainingSec, setCartPreviewRemainingSec] = useState(0);
  const [cartSubmitting, setCartSubmitting] = useState(false);
  const [cartError, setCartError] = useState(null);

  const [ordersState, setOrdersState] = useState({
    visible: false,
    loading: false,
    items: [],
    error: null,
  });

  const abortControllerRef = useRef(null);
  const activeRequestIdRef = useRef(null);
  const activeRequestConvIdRef = useRef(null);
  const slowTimerRef = useRef(null);
  const cartFetchControllerRef = useRef(null);
  const cartSubmitTokenRef = useRef(0);
  const historyFetchControllerRef = useRef(null);
  const historyOpTokenRef = useRef(0);
  const activeConvIdRef = useRef(conversationId);
  const prevIdentityRef = useRef(userIdentity);
  const userRef = useRef(user);
  const userIdentityRef = useRef(userIdentity);
  const cartRef = useRef(cart);
  const sendingLockRef = useRef(false);

  useEffect(() => {
    activeConvIdRef.current = conversationId;
  }, [conversationId]);

  useEffect(() => {
    userRef.current = user;
    userIdentityRef.current = userIdentity;
  }, [user, userIdentity]);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  // Hủy request tải lịch sử/tin nhắn cũ đang chạy và tăng token chống race condition
  const cancelHistoryFetch = useCallback(() => {
    historyOpTokenRef.current += 1;
    if (historyFetchControllerRef.current) {
      historyFetchControllerRef.current.abort();
      historyFetchControllerRef.current = null;
    }
    setLoadingOlderTurns(false);
  }, []);

  // Hủy request kiểm tra sản phẩm trước khi thêm giỏ và tăng token chống ghi đè
  const cancelCartFetch = useCallback(() => {
    cartSubmitTokenRef.current += 1;
    if (cartFetchControllerRef.current) {
      cartFetchControllerRef.current.abort();
      cartFetchControllerRef.current = null;
    }
    setCartSubmitting(false);
  }, []);

  // Hủy request chat đang chạy và dọn timer thông báo chậm
  const cancelActiveRequest = useCallback(() => {
    if (slowTimerRef.current) {
      clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    activeRequestIdRef.current = null;
    activeRequestConvIdRef.current = null;
    sendingLockRef.current = false;
    setLoading(false);
    setSlowNotice(false);
  }, []);

  // Xóa sạch toàn bộ dữ liệu riêng tư khi đổi tài khoản, đăng xuất hoặc nhận 401
  const clearAllPrivateState = useCallback(() => {
    cancelActiveRequest();
    cancelCartFetch();
    cancelHistoryFetch();
    setMessages([]);
    setGuestContext({ filters: {}, lastShownIds: [] });
    setConversationId(null);
    setConversationVersion(0);
    setTurnCount(0);
    setConversations([]);
    setConversationsNextCursor(null);
    setTurnsNextBefore(null);
    setHistoryViewOpen(false);
    setChatDisabled(false);
    setCartPreview(null);
    setCartPreviewRemainingSec(0);
    setCartError(null);
    setOrdersState({ visible: false, loading: false, items: [], error: null });
    setErrorBanner(null);
    setRetryCountdown(0);
  }, [cancelActiveRequest, cancelCartFetch, cancelHistoryFetch]);

  // Tự động xóa sạch trạng thái khi đổi tài khoản hoặc đăng xuất
  useEffect(() => {
    if (prevIdentityRef.current === userIdentity) return;
    prevIdentityRef.current = userIdentity;
    clearAllPrivateState();
  }, [userIdentity, clearAllPrivateState]);

  // Dọn tài nguyên khi unmount
  useEffect(() => {
    return () => {
      cancelActiveRequest();
      cancelCartFetch();
      cancelHistoryFetch();
    };
  }, [cancelActiveRequest, cancelCartFetch, cancelHistoryFetch]);

  // Bộ đếm ngược thời gian chờ sau lỗi 429
  useEffect(() => {
    if (retryCountdown <= 0) return undefined;
    const timer = setInterval(() => {
      setRetryCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  // Bộ đếm ngược tự động hủy bản xem trước thêm giỏ sau 2 phút
  useEffect(() => {
    if (!cartPreview?.expiresAt) {
      setCartPreviewRemainingSec(0);
      return undefined;
    }
    const updateRemaining = () => {
      const left = Math.ceil((cartPreview.expiresAt - Date.now()) / 1000);
      if (left <= 0) {
        setCartPreview(null);
        setCartPreviewRemainingSec(0);
        setCartError(null);
      } else {
        setCartPreviewRemainingSec(left);
      }
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [cartPreview]);

  // Tải danh sách đơn hàng của customer (chỉ xóa khi nhận 401 hoặc đổi tài khoản)
  const loadMyOrders = useCallback(async () => {
    const startIdentity = userIdentityRef.current;
    if (!startIdentity) {
      setOrdersState({ visible: true, loading: false, items: [], error: null });
      return;
    }

    setOrdersState((prev) => ({ ...prev, visible: true, loading: true, error: null }));
    try {
      const items = await fetchMyOrders();
      if (userIdentityRef.current !== startIdentity) return;
      setOrdersState({ visible: true, loading: false, items, error: null });
    } catch (err) {
      if (userIdentityRef.current !== startIdentity) return;
      if (err?.status === 401) {
        clearAllPrivateState();
        setErrorBanner('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
        refreshUser?.();
        return;
      }
      setOrdersState((prev) => ({
        ...prev,
        visible: true,
        loading: false,
        error: err?.message || 'Không thể tải danh sách đơn hàng lúc này.',
      }));
    }
  }, [clearAllPrivateState, refreshUser]);

  // Thêm tin nhắn vào danh sách (khách giới hạn 10 lượt, customer giữ đầy đủ lượt của hội thoại)
  const appendMessages = useCallback(
    (newEntries) => {
      setMessages((prev) => {
        const next = [...prev, ...newEntries];
        if (!isCustomer && next.length > MAX_GUEST_MESSAGES) {
          return next.slice(next.length - MAX_GUEST_MESSAGES);
        }
        return next;
      });
    },
    [isCustomer],
  );

  // Tải danh sách lịch sử hội thoại của customer
  const fetchConversationsList = useCallback(
    async ({ cursor = null, append = false } = {}) => {
      const startIdentity = userIdentityRef.current;
      if (!startIdentity || !isCustomer) return;

      if (append) {
        setConversationsLoadingMore(true);
      } else {
        setConversationsLoading(true);
      }
      setErrorBanner(null);

      try {
        const data = await listConversations({ cursor, limit: 20 });
        if (userIdentityRef.current !== startIdentity) return;
        const items = Array.isArray(data?.items) ? data.items : [];
        setConversations((prev) => (append ? [...prev, ...items] : items));
        setConversationsNextCursor(data?.nextCursor || null);
      } catch (err) {
        if (userIdentityRef.current !== startIdentity) return;
        if (err?.status === 401) {
          clearAllPrivateState();
          setErrorBanner('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          refreshUser?.();
          return;
        }
        setErrorBanner(err?.message || 'Không thể tải lịch sử trò chuyện lúc này.');
      } finally {
        if (userIdentityRef.current === startIdentity) {
          setConversationsLoading(false);
          setConversationsLoadingMore(false);
        }
      }
    },
    [isCustomer, clearAllPrivateState, refreshUser],
  );

  // Mở chế độ xem danh sách lịch sử hội thoại
  const openHistoryView = useCallback(() => {
    if (!isCustomer) return;
    setHistoryViewOpen(true);
    fetchConversationsList({ cursor: null, append: false });
  }, [isCustomer, fetchConversationsList]);

  // Đóng chế độ xem danh sách lịch sử
  const closeHistoryView = useCallback(() => {
    setHistoryViewOpen(false);
  }, []);

  // Tải thêm trang hội thoại cũ hơn
  const loadMoreConversations = useCallback(() => {
    if (!conversationsNextCursor || conversationsLoadingMore) return;
    fetchConversationsList({ cursor: conversationsNextCursor, append: true });
  }, [conversationsNextCursor, conversationsLoadingMore, fetchConversationsList]);

  // Mở một hội thoại đã lưu từ MongoDB (không tự gọi loadMyOrders, chống race condition)
  const openConversation = useCallback(
    async (targetId, { keepBanner = false } = {}) => {
      const startIdentity = userIdentityRef.current;
      if (!startIdentity || !isCustomer || !targetId) return;

      cancelActiveRequest();
      cancelCartFetch();
      cancelHistoryFetch();

      const opToken = historyOpTokenRef.current;
      const controller = new AbortController();
      historyFetchControllerRef.current = controller;

      setCartPreview(null);
      setCartError(null);
      setOrdersState({ visible: false, loading: false, items: [], error: null });
      if (!keepBanner) {
        setErrorBanner(null);
      }
      setLoading(true);

      try {
        const data = await getConversation(targetId, { limit: 20, signal: controller.signal });
        if (historyOpTokenRef.current !== opToken || userIdentityRef.current !== startIdentity) return;
        const conv = data?.conversation;
        if (!conv) return;

        setConversationId(conv.id);
        setConversationVersion(Number(conv.version) || 0);
        setTurnCount(Number(conv.turnCount) || 0);
        setTurnsNextBefore(data?.nextBefore || null);
        setMessages(turnsToHistoryMessages(data?.turns || []));
        setHistoryViewOpen(false);
      } catch (err) {
        if (err?.name === 'AbortError' || historyOpTokenRef.current !== opToken || userIdentityRef.current !== startIdentity) {
          return;
        }
        if (err?.status === 401) {
          clearAllPrivateState();
          setErrorBanner('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          refreshUser?.();
          return;
        }
        if (err?.status === 404) {
          setConversations((prev) => prev.filter((item) => item.id !== targetId));
          if (activeConvIdRef.current === targetId) {
            setConversationId(null);
            setConversationVersion(0);
            setTurnCount(0);
            setMessages([]);
            setTurnsNextBefore(null);
            setCartPreview(null);
          }
          setErrorBanner('Cuộc trò chuyện này không còn tồn tại hoặc đã hết hạn.');
          return;
        }
        setErrorBanner(err?.message || 'Không thể mở cuộc trò chuyện này.');
      } finally {
        if (historyOpTokenRef.current === opToken && userIdentityRef.current === startIdentity) {
          historyFetchControllerRef.current = null;
          setLoading(false);
        }
      }
    },
    [isCustomer, cancelActiveRequest, cancelCartFetch, cancelHistoryFetch, clearAllPrivateState, refreshUser],
  );

  // Tải thêm các lượt tin nhắn cũ hơn của hội thoại hiện tại (chống race khi đổi hội thoại)
  const loadOlderTurns = useCallback(async () => {
    const startIdentity = userIdentityRef.current;
    const requestedConvId = activeConvIdRef.current;
    if (!startIdentity || !isCustomer || !requestedConvId || !turnsNextBefore || loadingOlderTurns) return;

    cancelHistoryFetch();
    const opToken = historyOpTokenRef.current;
    const controller = new AbortController();
    historyFetchControllerRef.current = controller;

    setLoadingOlderTurns(true);
    try {
      const data = await getConversation(requestedConvId, {
        before: turnsNextBefore,
        limit: 20,
        signal: controller.signal,
      });
      if (
        historyOpTokenRef.current !== opToken ||
        userIdentityRef.current !== startIdentity ||
        activeConvIdRef.current !== requestedConvId
      ) {
        return;
      }
      const olderMessages = turnsToHistoryMessages(data?.turns || []);
      setMessages((prev) => [...olderMessages, ...prev]);
      setTurnsNextBefore(data?.nextBefore || null);
    } catch (err) {
      if (err?.name === 'AbortError' || historyOpTokenRef.current !== opToken || userIdentityRef.current !== startIdentity) {
        return;
      }
      if (err?.status === 401) {
        clearAllPrivateState();
        setErrorBanner('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
        refreshUser?.();
        return;
      }
      setErrorBanner(err?.message || 'Không thể tải thêm tin nhắn cũ.');
    } finally {
      if (historyOpTokenRef.current === opToken && userIdentityRef.current === startIdentity) {
        historyFetchControllerRef.current = null;
        setLoadingOlderTurns(false);
      }
    }
  }, [isCustomer, turnsNextBefore, loadingOlderTurns, cancelHistoryFetch, clearAllPrivateState, refreshUser]);

  // Xóa một cuộc trò chuyện (hủy request đang chạy nếu thuộc hội thoại đó)
  const removeConversation = useCallback(
    async (targetId) => {
      const startIdentity = userIdentityRef.current;
      if (!startIdentity || !isCustomer || !targetId || deletingConversationId) return;

      cancelHistoryFetch();
      if (activeRequestConvIdRef.current === targetId) {
        cancelActiveRequest();
      }
      if (activeConvIdRef.current === targetId) {
        cancelCartFetch();
        setCartPreview(null);
        setCartError(null);
      }

      setDeletingConversationId(targetId);
      setErrorBanner(null);

      try {
        await deleteConversation(targetId);
        if (userIdentityRef.current !== startIdentity) return;
        setConversations((prev) => prev.filter((item) => item.id !== targetId));
        if (activeConvIdRef.current === targetId) {
          setConversationId(null);
          setConversationVersion(0);
          setTurnCount(0);
          setMessages([]);
          setTurnsNextBefore(null);
        }
      } catch (err) {
        if (userIdentityRef.current !== startIdentity) return;
        if (err?.status === 401) {
          clearAllPrivateState();
          setErrorBanner('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          refreshUser?.();
          return;
        }
        if (err?.status === 404) {
          setConversations((prev) => prev.filter((item) => item.id !== targetId));
          if (activeConvIdRef.current === targetId) {
            setConversationId(null);
            setConversationVersion(0);
            setTurnCount(0);
            setMessages([]);
            setTurnsNextBefore(null);
          }
          return;
        }
        setErrorBanner(err?.message || 'Không thể xóa cuộc trò chuyện lúc này.');
      } finally {
        if (userIdentityRef.current === startIdentity) {
          setDeletingConversationId(null);
        }
      }
    },
    [isCustomer, deletingConversationId, cancelActiveRequest, cancelCartFetch, cancelHistoryFetch, clearAllPrivateState, refreshUser],
  );

  // Mở khung xác nhận thêm vào giỏ từ thẻ sản phẩm gợi ý
  const openCartPreviewFromCard = useCallback(
    (card, quantity = 1) => {
      if (!card || !card.available || card.unavailable) return;
      cancelCartFetch();
      setCartError(null);
      setCartPreview({
        productId: card.productId,
        name: card.name,
        slug: card.slug || '',
        price: Number(card.price) || 0,
        oldPrice: null,
        priceChanged: false,
        available: true,
        image: card.image || null,
        quantity: Math.max(1, Math.min(20, Number(quantity) || 1)),
        expiresAt: Date.now() + CART_PREVIEW_TTL_MS,
      });
    },
    [cancelCartFetch],
  );

  // Hủy khung xác nhận thêm vào giỏ
  const dismissCartPreview = useCallback(() => {
    cancelCartFetch();
    setCartPreview(null);
    setCartPreviewRemainingSec(0);
    setCartError(null);
  }, [cancelCartFetch]);

  // Gửi tin nhắn người dùng lên POST /api/chat/messages (tự tạo hội thoại nếu customer chưa có)
  const sendMessage = useCallback(
    async (rawText) => {
      const text = typeof rawText === 'string' ? rawText.trim() : '';
      if (!text || loading || sendingLockRef.current || retryCountdown > 0 || isAdmin) return;
      if (isCustomer && (chatDisabled || turnCount >= MAX_CUSTOMER_TURNS)) return;

      cancelActiveRequest();
      sendingLockRef.current = true;
      setErrorBanner(null);

      const requestId = generateRequestId();
      const startIdentity = userIdentityRef.current;
      const controller = new AbortController();

      abortControllerRef.current = controller;
      activeRequestIdRef.current = requestId;
      setLoading(true);
      setSlowNotice(false);

      // Hiện thông báo chờ nếu phản hồi quá 2 giây
      slowTimerRef.current = setTimeout(() => {
        if (activeRequestIdRef.current === requestId) {
          setSlowNotice(true);
        }
      }, SLOW_NOTICE_DELAY_MS);

      let targetConvId = conversationId;
      let targetVersion = conversationVersion;

      // Với customer chưa có conversationId: tạo trước và giữ lại ID + version 0 kể cả khi gửi tin bị lỗi
      if (isCustomer && !targetConvId) {
        try {
          const created = await createConversation({ signal: controller.signal });
          if (activeRequestIdRef.current !== requestId || userIdentityRef.current !== startIdentity) {
            return;
          }
          targetConvId = created.id;
          targetVersion = Number(created.version) || 0;
          setConversationId(targetConvId);
          setConversationVersion(targetVersion);
          setTurnCount(Number(created.turnCount) || 0);
          setChatDisabled(false);
        } catch (err) {
          if (err?.name === 'AbortError' || userIdentityRef.current !== startIdentity) {
            return;
          }
          if (err?.status === 503) {
            setChatDisabled(true);
            setErrorBanner('Trợ lý mua sắm hiện đang tạm tắt. Bạn vẫn có thể xem hoặc xóa lịch sử trò chuyện.');
          } else if (err?.status === 401) {
            clearAllPrivateState();
            setErrorBanner('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
            refreshUser?.();
          } else {
            setErrorBanner(err?.message || 'Không thể khởi tạo cuộc trò chuyện mới.');
          }
          cancelActiveRequest();
          return;
        }
      }

      activeRequestConvIdRef.current = targetConvId || null;

      appendMessages([
        {
          id: `u-${requestId}`,
          role: 'user',
          text,
          isHistory: false,
          createdAt: new Date().toISOString(),
        },
      ]);

      const activeProductId =
        pageProduct?.productId && pageProduct?.pathname === pathname ? pageProduct.productId : undefined;
      const pagePayload = {
        kind: detectPageKind(pathname, Boolean(activeProductId)),
        ...(activeProductId ? { productId: activeProductId } : {}),
      };

      const bodyPayload = isCustomer
        ? {
            requestId,
            text,
            conversationId: targetConvId,
            version: targetVersion,
            page: pagePayload,
          }
        : {
            requestId,
            text,
            page: pagePayload,
            guestContext,
          };

      try {
        const res = await sendChatMessage(bodyPayload, { signal: controller.signal });

        // Bỏ qua kết quả muộn nếu requestId hoặc tài khoản đã thay đổi
        if (activeRequestIdRef.current !== requestId || userIdentityRef.current !== startIdentity) {
          return;
        }

        if (isCustomer) {
          setConversationId(res.conversationId || targetConvId);
          setConversationVersion(Number(res.version) || targetVersion + 1);
          setTurnCount(Number(res.turnCount) || turnCount + 1);
          setChatDisabled(false);
          setConversations((prev) => {
            if (!res.conversationId) return prev;
            const summaryItem = {
              id: res.conversationId,
              title: res.title || 'Cuộc trò chuyện mới',
              turnCount: Number(res.turnCount) || 1,
              version: Number(res.version) || 1,
              updatedAt: res.checkedAt || new Date().toISOString(),
              expiresAt: res.expiresAt || '',
            };
            return [summaryItem, ...prev.filter((item) => item.id !== res.conversationId)];
          });
        } else if (res.guestContext) {
          setGuestContext({
            filters: res.guestContext.filters || {},
            lastShownIds: Array.isArray(res.guestContext.lastShownIds) ? res.guestContext.lastShownIds.slice(0, 3) : [],
          });
        }

        appendMessages([
          {
            id: `a-${requestId}`,
            role: 'assistant',
            text: res.reply || 'Mình đã xử lý yêu cầu của bạn.',
            cards: Array.isArray(res.cards) ? res.cards : [],
            comparison: res.comparison || null,
            degraded: Boolean(res.degraded),
            intent: res.intent || 'search',
            isHistory: false,
            createdAt: res.checkedAt || new Date().toISOString(),
          },
        ]);

        // Mở xem trước thêm giỏ nếu backend trả về cartPreview khả dụng
        if (res.cartPreview && res.cartPreview.available) {
          cancelCartFetch();
          setCartError(null);
          setCartPreview({
            productId: res.cartPreview.productId,
            name: res.cartPreview.name,
            slug: res.cartPreview.slug || '',
            price: Number(res.cartPreview.price) || 0,
            oldPrice: null,
            priceChanged: false,
            available: true,
            image: res.cartPreview.image || null,
            quantity: Math.max(1, Math.min(20, Number(res.cartPreview.quantity) || 1)),
            expiresAt: Date.now() + CART_PREVIEW_TTL_MS,
          });
        }

        // Kích hoạt hiển thị đơn hàng khi intent là my_orders ở lượt trực tiếp
        if (res.action?.type === 'show_orders') {
          loadMyOrders();
        }
      } catch (err) {
        if (err?.name === 'AbortError') {
          if (userIdentityRef.current === startIdentity) {
            setErrorBanner('Đã dừng yêu cầu theo thao tác của bạn.');
          }
          return;
        }
        if (activeRequestIdRef.current !== requestId || userIdentityRef.current !== startIdentity) {
          return;
        }

        if (err?.status === 429) {
          const waitSec = err.retryAfterSec || 5;
          setRetryCountdown(waitSec);
          setErrorBanner(err.message || `Bạn gửi yêu cầu quá nhanh. Vui lòng chờ ${waitSec} giây.`);
        } else if (err?.status === 401) {
          clearAllPrivateState();
          setErrorBanner('Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.');
          refreshUser?.();
        } else if (err?.status === 503) {
          setChatDisabled(true);
          setErrorBanner(
            isCustomer
              ? 'Trợ lý mua sắm hiện đang tạm tắt. Bạn vẫn có thể xem hoặc xóa lịch sử trò chuyện.'
              : err.message || 'Trợ lý mua sắm hiện đang tạm bảo trì.',
          );
        } else if (err?.status === 404 && isCustomer) {
          setConversationId(null);
          setConversationVersion(0);
          setTurnCount(0);
          setMessages([]);
          setTurnsNextBefore(null);
          setCartPreview(null);
          setErrorBanner('Cuộc trò chuyện này không còn tồn tại hoặc đã hết hạn. Hãy bắt đầu cuộc trò chuyện mới.');
        } else if (err?.status === 400) {
          // Gỡ tin nhắn vừa thêm tạm để UI không giữ nội dung nhạy cảm bị từ chối
          setMessages((prev) => prev.filter((msg) => msg.id !== `u-${requestId}`));
          setErrorBanner(err?.message || 'Nội dung gửi đi không hợp lệ.');
        } else if (err?.status === 409 && err?.code === 'TURN_LIMIT') {
          setTurnCount(MAX_CUSTOMER_TURNS);
          setErrorBanner('Cuộc trò chuyện đã đạt giới hạn 100 lượt. Vui lòng tạo cuộc trò chuyện mới.');
        } else if (err?.status === 409 && err?.code === 'VERSION_CONFLICT' && targetConvId) {
          setErrorBanner('Cuộc trò chuyện vừa được cập nhật ở thiết bị khác. Đang đồng bộ lại...');
          openConversation(targetConvId, { keepBanner: true });
        } else {
          setErrorBanner(err?.message || 'Không thể kết nối tới trợ lý mua sắm. Vui lòng thử lại.');
        }
      } finally {
        if (activeRequestIdRef.current === requestId) {
          if (slowTimerRef.current) {
            clearTimeout(slowTimerRef.current);
            slowTimerRef.current = null;
          }
          abortControllerRef.current = null;
          activeRequestIdRef.current = null;
          activeRequestConvIdRef.current = null;
          sendingLockRef.current = false;
          setLoading(false);
          setSlowNotice(false);
        }
      }
    },
    [
      loading,
      retryCountdown,
      isAdmin,
      isCustomer,
      chatDisabled,
      turnCount,
      conversationId,
      conversationVersion,
      cancelActiveRequest,
      cancelCartFetch,
      appendMessages,
      pageProduct,
      pathname,
      guestContext,
      loadMyOrders,
      clearAllPrivateState,
      refreshUser,
      openConversation,
    ],
  );

  // Dừng yêu cầu đang chạy theo thao tác người dùng
  const stopRequest = useCallback(() => {
    cancelActiveRequest();
  }, [cancelActiveRequest]);

  // Xác nhận thêm sản phẩm vào giỏ sau khi kiểm tra giá và tồn kho mới nhất từ DB
  const confirmCartPreview = useCallback(async () => {
    if (!cartPreview || cartSubmitting) return;

    const preview = cartPreview;
    if (Date.now() >= preview.expiresAt) {
      setCartPreview(null);
      setCartPreviewRemainingSec(0);
      setCartError('Phiên xác nhận thêm vào giỏ đã hết hạn (2 phút). Vui lòng chọn lại sản phẩm.');
      return;
    }

    const snapshotUserId = userRef.current?.id ? String(userRef.current.id) : null;
    const snapshotRole = userRef.current?.role || null;

    cancelCartFetch();
    const submitToken = cartSubmitTokenRef.current;
    const controller = new AbortController();
    cartFetchControllerRef.current = controller;

    setCartSubmitting(true);
    setCartError(null);

    try {
      const fresh = await fetchFreshProduct(preview.productId, { signal: controller.signal });

      if (cartSubmitTokenRef.current !== submitToken) return;

      if (Date.now() >= preview.expiresAt) {
        setCartPreview(null);
        setCartPreviewRemainingSec(0);
        setCartError('Phiên xác nhận thêm vào giỏ đã hết hạn. Vui lòng chọn lại sản phẩm.');
        return;
      }

      const currentUserId = userRef.current?.id ? String(userRef.current.id) : null;
      const currentRole = userRef.current?.role || null;
      if (currentUserId !== snapshotUserId || currentRole !== snapshotRole || currentRole === 'admin') {
        setCartPreview(null);
        setCartError('Trạng thái tài khoản đã thay đổi. Vui lòng thực hiện lại.');
        return;
      }

      if (!fresh || String(fresh._id) !== String(preview.productId) || fresh.isActive !== true) {
        setCartPreview(null);
        setCartError('Sản phẩm hiện không còn kinh doanh.');
        return;
      }

      const freshStock = Number(fresh.stock) || 0;
      const existingLine = (cartRef.current?.items || []).find(
        (item) => String(item.productId) === String(preview.productId),
      );
      const existingQty = Number(existingLine?.quantity) || 0;
      const totalRequested = existingQty + preview.quantity;

      if (freshStock <= 0 || totalRequested > freshStock) {
        setCartError(
          freshStock <= 0
            ? 'Sản phẩm vừa hết hàng.'
            : `Kho chỉ còn ${freshStock} sản phẩm (trong giỏ bạn đã có ${existingQty}).`,
        );
        return;
      }

      const freshPrice = Number(fresh.price) || 0;
      if (freshPrice !== Number(preview.price)) {
        setCartPreview({
          ...preview,
          price: freshPrice,
          oldPrice: preview.price,
          priceChanged: true,
          expiresAt: Date.now() + CART_PREVIEW_TTL_MS,
        });
        setCartError('Giá sản phẩm vừa cập nhật. Vui lòng kiểm tra giá mới và bấm xác nhận lại.');
        return;
      }

      await addToCart(preview.productId, preview.quantity, fresh);

      if (cartSubmitTokenRef.current !== submitToken || userIdentityRef.current !== snapshotUserId) {
        return;
      }

      setCartPreview(null);
      setCartPreviewRemainingSec(0);
      setCartError(null);
      appendMessages([
        {
          id: `sys-cart-${Date.now()}`,
          role: 'assistant',
          text: `Đã thêm "${preview.name}" (SL: ${preview.quantity}) vào giỏ hàng của bạn.`,
          cards: [],
          comparison: null,
          degraded: false,
          intent: 'cart_confirmed',
          isHistory: false,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      if (err?.name === 'AbortError' || cartSubmitTokenRef.current !== submitToken) {
        return;
      }
      if (err?.code === 'NETWORK_ERROR' || err?.status === 0) {
        refreshCart?.();
        setCartError('Mất kết nối khi thêm vào giỏ. Vui lòng kiểm tra lại giỏ hàng trước khi thử lại.');
      } else {
        setCartError(err?.message || 'Không thể thêm sản phẩm vào giỏ lúc này.');
      }
    } finally {
      if (cartSubmitTokenRef.current === submitToken) {
        cartFetchControllerRef.current = null;
        setCartSubmitting(false);
      }
    }
  }, [cartPreview, cartSubmitting, cancelCartFetch, addToCart, appendMessages, refreshCart]);

  // Bắt đầu một cuộc trò chuyện mới (cho cả khách và customer)
  const resetConversation = useCallback(() => {
    cancelActiveRequest();
    cancelCartFetch();
    cancelHistoryFetch();
    setMessages([]);
    setGuestContext({ filters: {}, lastShownIds: [] });
    setConversationId(null);
    setConversationVersion(0);
    setTurnCount(0);
    setTurnsNextBefore(null);
    setHistoryViewOpen(false);
    setErrorBanner(null);
    setCartPreview(null);
    setCartError(null);
    setOrdersState({ visible: false, loading: false, items: [], error: null });
  }, [cancelActiveRequest, cancelCartFetch, cancelHistoryFetch]);

  return {
    isCustomer,
    messages,
    guestContext,
    loading,
    slowNotice,
    errorBanner,
    retryCountdown,
    chatDisabled,
    conversationId,
    conversationVersion,
    turnCount,
    conversations,
    hasMoreConversations: Boolean(conversationsNextCursor),
    conversationsLoading,
    conversationsLoadingMore,
    deletingConversationId,
    hasMoreTurns: Boolean(turnsNextBefore),
    loadingOlderTurns,
    historyViewOpen,
    cartPreview,
    cartPreviewRemainingSec,
    cartSubmitting,
    cartError,
    ordersState,
    pageProduct: pageProduct?.pathname === pathname ? pageProduct : null,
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
  };
}
