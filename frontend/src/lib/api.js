// Chuyển phản hồi lỗi HTTP (đặc biệt trang HTML 502/503/504 từ proxy) thành thông báo tiếng Việt thân thiện
function resolveErrorMessage(status, contentType, data, statusText) {
  const errorData = typeof data === 'object' && data !== null ? data : {};
  if (typeof errorData.message === 'string' && errorData.message.trim()) {
    return errorData.message.trim();
  }

  const isHtmlContentType = Boolean(contentType && contentType.toLowerCase().includes('text/html'));
  const isHtmlBody =
    typeof data === 'string' && /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(data);
  const isHtml = isHtmlContentType || isHtmlBody;
  const isGatewayError = status === 502 || status === 503 || status === 504;

  // Không trả raw HTML hoặc chuỗi quá dài trực tiếp ra giao diện người dùng
  if (isHtml || isGatewayError) {
    if (isGatewayError) {
      return `Máy chủ đang khởi động lại hoặc tạm gián đoạn (mã ${status}). Vui lòng thử lại sau vài giây.`;
    }
    if (status >= 500) {
      return `Hệ thống đang gặp sự cố tạm thời (mã ${status}). Vui lòng thử lại sau.`;
    }
    if (status === 429) {
      return 'Bạn thao tác quá nhanh. Vui lòng chờ một lát rồi thử lại.';
    }
    if (status === 401) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }
    if (status === 403) {
      return 'Bạn không có quyền thực hiện thao tác này.';
    }
    if (status === 404) {
      return 'Không tìm thấy dữ liệu yêu cầu.';
    }
    return `Yêu cầu không thành công (mã ${status}). Vui lòng thử lại.`;
  }

  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (trimmed && trimmed.length <= 240) {
      return trimmed;
    }
    if (trimmed.length > 240) {
      if (status >= 500) {
        return `Hệ thống đang gặp sự cố tạm thời (mã ${status}). Vui lòng thử lại sau.`;
      }
      return `Yêu cầu không thành công (mã ${status}). Vui lòng thử lại.`;
    }
  }

  return statusText || 'Yêu cầu không thành công';
}

/**
 * Custom Error class for API responses
 */
export class ApiError extends Error {
  constructor(status, code, message, fieldErrors = null) {
    super(message || 'Đã có lỗi xảy ra');
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Universal API request wrapper
 * Automatically handles credentials (httpOnly JWT cookie), JSON serialization,
 * and standard error response parsing.
 */
async function request(endpoint, options = {}) {
  const url =
    endpoint.startsWith('http://') || endpoint.startsWith('https://') || endpoint.startsWith('/')
      ? endpoint
      : `/${endpoint}`;

  const headers = {
    ...options.headers,
  };

  let body = options.body;
  // If body is NOT FormData, default to application/json
  if (body !== undefined && body !== null && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const config = {
    ...options,
    body,
    headers,
    credentials: 'include', // Crucial for sending & receiving httpOnly auth cookie
  };

  let response;
  try {
    response = await fetch(url, config);
  } catch (err) {
    throw new ApiError(0, 'NETWORK_ERROR', 'Không thể kết nối đến máy chủ. Vui lòng thử lại sau.');
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get('content-type');
  const isJson = contentType && contentType.includes('application/json');
  let data = null;
  if (isJson) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    const errorData = typeof data === 'object' && data !== null ? data : {};
    const friendlyMessage = resolveErrorMessage(response.status, contentType, data, response.statusText);
    const fallbackCode =
      response.status === 502 || response.status === 503 || response.status === 504
        ? 'GATEWAY_ERROR'
        : 'UNKNOWN_ERROR';
    throw new ApiError(
      response.status,
      errorData.code || fallbackCode,
      friendlyMessage,
      errorData.fieldErrors || null
    );
  }

  return data;
}

export const api = {
  get: (url, options = {}) => request(url, { ...options, method: 'GET' }),
  post: (url, body, options = {}) => request(url, { ...options, method: 'POST', body }),
  put: (url, body, options = {}) => request(url, { ...options, method: 'PUT', body }),
  patch: (url, body, options = {}) => request(url, { ...options, method: 'PATCH', body }),
  delete: (url, options = {}) => request(url, { ...options, method: 'DELETE' }),
};

export default api;
