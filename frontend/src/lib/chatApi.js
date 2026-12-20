// Lớp gọi API riêng cho trợ lý mua sắm AI (giữ nguyên AbortError, đọc Retry-After, lọc PII đơn hàng)

// Lớp lỗi chuẩn cho các lời gọi API của trợ lý mua sắm
export class ChatApiError extends Error {
  constructor(status, code, message, { retryAfterSec = null, fieldErrors = null } = {}) {
    super(message || 'Đã có lỗi xảy ra');
    this.name = 'ChatApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
    this.fieldErrors = fieldErrors;
  }
}

// Chuyển đổi header Retry-After (số giây hoặc HTTP-date) thành số giây nguyên dương
export function parseRetryAfter(headerValue) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs > 0 ? secs : 1;
  }
  const targetMs = Date.parse(trimmed);
  if (Number.isFinite(targetMs)) {
    const diffSec = Math.ceil((targetMs - Date.now()) / 1000);
    return Math.max(1, diffSec);
  }
  return null;
}

// Ánh xạ mã lỗi HTTP từ proxy/WAF không trả JSON sang thông điệp tiếng Việt an toàn
function mapNonJsonStatusError(status) {
  if (status === 401) return { code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' };
  if (status === 403) return { code: 'FORBIDDEN', message: 'Yêu cầu tạm thời bị từ chối bởi hệ thống bảo vệ.' };
  if (status === 413) return { code: 'PAYLOAD_TOO_LARGE', message: 'Nội dung gửi đi vượt quá giới hạn cho phép.' };
  if (status === 429) return { code: 'TOO_MANY_REQUESTS', message: 'Bạn thao tác hơi nhanh, vui lòng đợi một chút rồi thử lại.' };
  if (status === 503) return { code: 'CHAT_UNAVAILABLE', message: 'Trợ lý mua sắm hiện đang tạm bảo trì.' };
  if (status === 504) return { code: 'TIMEOUT', message: 'Hệ thống phản hồi chậm, vui lòng thử lại.' };
  return { code: 'HTTP_ERROR', message: 'Không thể xử lý yêu cầu lúc này. Vui lòng thử lại sau.' };
}

// Gửi request fetch với credentials: 'include' và giữ nguyên AbortError ở mọi giai đoạn
async function chatFetchJson(url, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...options.headers,
  };

  let body = options.body;
  if (body !== undefined && body !== null && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, {
      ...options,
      body,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new ChatApiError(0, 'NETWORK_ERROR', 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng và thử lại.');
  }

  // Trả null ngay cho phản hồi 204 No Content trước khi đọc body
  if (response.status === 204) {
    return null;
  }

  // Đọc header Retry-After trước khi đọc body để phục vụ đếm ngược 429
  const retryAfterSec = response.status === 429 ? parseRetryAfter(response.headers.get('retry-after')) : null;
  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.toLowerCase().includes('application/json');

  let parsed = null;
  if (isJson) {
    try {
      parsed = await response.json();
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      parsed = null;
    }
  } else {
    // Tiêu thụ body để giải phóng kết nối nhưng tuyệt đối không hiển thị HTML thô từ proxy/WAF
    try {
      await response.text();
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw err;
      }
    }
  }

  if (!response.ok) {
    if (parsed && typeof parsed === 'object') {
      throw new ChatApiError(
        response.status,
        parsed.code || mapNonJsonStatusError(response.status).code,
        parsed.message || mapNonJsonStatusError(response.status).message,
        { retryAfterSec, fieldErrors: parsed.fieldErrors || null },
      );
    }
    const fallback = mapNonJsonStatusError(response.status);
    throw new ChatApiError(response.status, fallback.code, fallback.message, { retryAfterSec });
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new ChatApiError(response.status, 'INVALID_RESPONSE', 'Phản hồi từ máy chủ không đúng định dạng.');
  }

  return parsed;
}

// Gửi một lượt tin nhắn tới POST /api/chat/messages
export async function sendChatMessage(payload, { signal } = {}) {
  return chatFetchJson('/api/chat/messages', {
    method: 'POST',
    body: payload,
    signal,
  });
}

// Tạo cuộc trò chuyện mới trên MongoDB cho customer
export async function createConversation({ signal } = {}) {
  return chatFetchJson('/api/chat/conversations', {
    method: 'POST',
    body: {},
    signal,
  });
}

// Liệt kê danh sách lịch sử hội thoại của customer (hỗ trợ phân trang cursor)
export async function listConversations({ cursor = null, limit = 20, signal } = {}) {
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  if (limit) params.set('limit', String(limit));
  const qs = params.toString();
  return chatFetchJson(`/api/chat/conversations${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });
}

// Lấy chi tiết một cuộc trò chuyện cùng các lượt đã hydrate (hỗ trợ phân trang ngược before)
export async function getConversation(id, { before = null, limit = 20, signal } = {}) {
  const safeId = encodeURIComponent(String(id || ''));
  const params = new URLSearchParams();
  if (before) params.set('before', before);
  if (limit) params.set('limit', String(limit));
  const qs = params.toString();
  return chatFetchJson(`/api/chat/conversations/${safeId}${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });
}

// Xóa một cuộc trò chuyện của customer
export async function deleteConversation(id, { signal } = {}) {
  const safeId = encodeURIComponent(String(id || ''));
  return chatFetchJson(`/api/chat/conversations/${safeId}`, {
    method: 'DELETE',
    signal,
  });
}

// Lấy thông tin sản phẩm mới nhất từ DB (không dùng cache) để xác nhận trước khi thêm giỏ
export async function fetchFreshProduct(productId, { signal } = {}) {
  const safeId = encodeURIComponent(String(productId || ''));
  return chatFetchJson(`/api/products/${safeId}`, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });
}

// Lấy danh sách đơn hàng gần đây của customer và chỉ giữ lại các trường hiển thị không chứa PII
export async function fetchMyOrders({ signal } = {}) {
  const data = await chatFetchJson('/api/orders?page=1&pageSize=5', {
    method: 'GET',
    cache: 'no-store',
    signal,
  });

  const rawItems = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  return rawItems.map((order) => ({
    id: String(order._id || order.id || ''),
    orderCode: String(order.orderCode || ''),
    status: String(order.status || 'pending'),
    paymentStatus: String(order.paymentStatus || 'unpaid'),
    createdAt: order.createdAt || '',
    total: Number(order.total) || 0,
    itemCount: Array.isArray(order.items)
      ? order.items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0)
      : Number(order.itemCount) || 0,
  }));
}
