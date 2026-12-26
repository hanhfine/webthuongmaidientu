// Dịch vụ điều phối trợ lý mua sắm AI (Hybrid RAG 2 bước, lọc PII, giới hạn đồng thời, lưu lịch sử MongoDB cho customer)
import mongoose from 'mongoose';
import { AppError } from '../lib/errors.js';
import { toObjectId } from '../lib/ids.js';
import { containsSensitiveLeak } from '../middleware/wafDefense.js';
import { findPublicForAssistant } from './productService.js';
import { createOllamaAdapter } from './ollamaAdapter.js';
import { ChatConversation } from '../models/ChatConversation.js';
import { ChatTurn } from '../models/ChatTurn.js';
import {
  computeExpiresAt,
  computeInputHash,
  hydrateTurns,
  sanitizeStoredInput,
  sanitizeTitle,
} from './chatConversationService.js';
import {
  ACCESSORY_SUBTYPE_KEYS,
  SUBTYPE_LABELS,
  buildProductCard,
  cleanAssistantQuery,
  compareProducts,
  extractAllowedSpecs,
  extractRuleFilters,
  filterByAccessorySubType,
  filterByKeywordTokens,
  filterByLaptopSubType,
  findBestProductMatchForQuery,
  mergeFilters,
  rankProductsDeterministic,
  sanitizeDescription,
} from '../lib/catalogAssistant.js';
import { extractIntentOutputSchema, rankAndExplainOutputSchema } from '../validators/chatValidator.js';

const MAX_ACTIVE_INFERENCE = 1;
const MAX_QUEUED_INFERENCE = 4;
const MIN_STEP2_BUDGET_MS = 4000;
const MAX_TURNS_PER_CONVERSATION = 100;

const VN_PHONE_REGEX = /(?<!\d)(?:\+84|84|0)[ .-]?(?:3|5|7|8|9)(?:\d[ .-]?){8}(?!\d)/;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const OTP_REGEX = /\b(?:otp|mã\s*xác\s*(?:thực|nhận)|mã\s*otp)\s*[:#-]?\s*\d{4,8}\b/i;
const ORDER_CODE_REGEX = /(?:\bDH[0-9A-F]{8}\b|\b(?:ORD|DH|ORDER)[-_]?\d{4,}\b)/i;

// Kiểm tra một chuỗi có chứa dữ liệu nhạy cảm hoặc thông tin cá nhân (PII) hay không
export function containsChatPiiOrSecret(str) {
  if (typeof str !== 'string' || !str) return false;
  return (
    containsSensitiveLeak(str) ||
    VN_PHONE_REGEX.test(str) ||
    EMAIL_REGEX.test(str) ||
    OTP_REGEX.test(str) ||
    ORDER_CODE_REGEX.test(str)
  );
}

// Quét toàn bộ chuỗi đầu vào trong payload chat để chặn rò rỉ PII trước khi xử lý
function assertNoSensitiveInput(input) {
  const stringsToCheck = [input.text];
  const filters = input.guestContext?.filters;
  if (filters) {
    if (typeof filters.brand === 'string') stringsToCheck.push(filters.brand);
    if (typeof filters.q === 'string') stringsToCheck.push(filters.q);
    if (Array.isArray(filters.excludedBrands)) {
      stringsToCheck.push(...filters.excludedBrands);
    }
    if (Array.isArray(filters.needs)) {
      stringsToCheck.push(...filters.needs);
    }
  }

  for (const val of stringsToCheck) {
    if (containsChatPiiOrSecret(val)) {
      throw new AppError(
        400,
        'VALIDATION',
        'Vui lòng không nhập thông tin nhạy cảm như số thẻ, số điện thoại, email, mã OTP hoặc mã đơn hàng.',
      );
    }
  }
}

// Tạo bộ điều phối hàng đợi suy luận (tối đa 1 đang chạy + 4 chờ, hỗ trợ hủy qua signal)
export function createInferenceLimiter({ maxActive = MAX_ACTIVE_INFERENCE, maxQueued = MAX_QUEUED_INFERENCE } = {}) {
  let activeCount = 0;
  const queue = [];

  // Giải phóng lượt và kích hoạt tác vụ tiếp theo trong hàng đợi
  function release() {
    activeCount = Math.max(0, activeCount - 1);
    while (activeCount < maxActive && queue.length > 0) {
      const next = queue.shift();
      if (next.cancelled) continue;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      activeCount += 1;
      next.resolve();
      return;
    }
  }

  // Tạo lỗi phù hợp theo lý do hủy tín hiệu (hết deadline hay client chủ động dừng)
  function createAbortError(signal) {
    const reasonMsg = String(signal?.reason?.message || '');
    if (reasonMsg === 'CHAT_DEADLINE_EXCEEDED') {
      return new AppError(504, 'CHAT_TIMEOUT', 'Trợ lý phản hồi quá thời gian cho phép');
    }
    return new AppError(499, 'REQUEST_ABORTED', 'Yêu cầu đã bị hủy');
  }

  // Xin cấp lượt suy luận hoặc báo quá tải 429 kèm thời gian chờ thử lại
  function acquire(signal) {
    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal));
    }
    if (activeCount < maxActive) {
      activeCount += 1;
      return Promise.resolve();
    }
    if (queue.length >= maxQueued) {
      const err = new AppError(429, 'TOO_MANY_REQUESTS', 'Trợ lý đang bận xử lý nhiều yêu cầu, vui lòng thử lại sau ít giây');
      err.retryAfterSec = 3;
      return Promise.reject(err);
    }

    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, cancelled: false, signal, onAbort: null };
      if (signal) {
        waiter.onAbort = () => {
          waiter.cancelled = true;
          const idx = queue.indexOf(waiter);
          if (idx !== -1) queue.splice(idx, 1);
          reject(createAbortError(signal));
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      queue.push(waiter);
    });
  }

  return {
    async run(fn, signal) {
      await acquire(signal);
      try {
        return await fn();
      } finally {
        release();
      }
    },
  };
}

const defaultLimiter = createInferenceLimiter();

// Kết hợp signal từ request HTTP và bộ đếm thời gian tổng timeoutMs
function createDeadlineController(timeoutMs, externalSignal) {
  const controller = new AbortController();
  const startedAt = Date.now();
  const deadlineAt = startedAt + timeoutMs;

  const timer = setTimeout(() => {
    controller.abort(new Error('CHAT_DEADLINE_EXCEEDED'));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal.reason || new Error('CLIENT_ABORTED'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason || new Error('CLIENT_ABORTED'));
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    remainingMs: () => Math.max(0, deadlineAt - Date.now()),
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

// Chuẩn bị dữ liệu ứng viên rút gọn để gửi cho bước 2 LLM (không lộ trường tồn kho nội bộ)
function toLlmCandidate(product) {
  const { specs } = extractAllowedSpecs(product.specs);
  return {
    id: String(product._id),
    name: sanitizeDescription(product.name, 120),
    brand: sanitizeDescription(product.brand || '', 60),
    price: Number(product.price) || 0,
    available: product.isActive === true && Number(product.stock) > 0,
    ratingAvg: Number(product.ratingAvg || 0),
    ratingCount: Number(product.ratingCount || 0),
    specs,
    description: sanitizeDescription(product.description || '', 260),
  };
}

const NEGATION_KEYWORD_REGEX =
  /(?:^|[\s,;.!?])(?:trừ|tru|không\s+lấy|khong\s+lay|ngoại\s+trừ|ngoai\s+tru|tránh|tranh|không\s+muốn|khong\s+muon|bỏ\s+hãng|bo\s+hang|không\s+phải|khong\s+phai|bỏ\s+qua|bo\s+qua|loại\s+trừ|loai\s+tru)(?=$|[\s,;.!?])/i;

// Bổ trợ và xác minh kết quả bước 1 từ LLM bằng bộ trích xuất luật và câu gốc
function supplementExtractedWithRules(llmResult, ruleResult, rawText = '') {
  const mergedSet = { ...(llmResult?.set || {}) };

  // Chống LLM gán nhầm excludedBrands khi câu gốc không có từ khóa phủ định
  if (!NEGATION_KEYWORD_REGEX.test(rawText)) {
    delete mergedSet.excludedBrands;
  }

  // Chống LLM bịa khoảng giá/RAM từ ví dụ few-shot khi câu gốc không chứa chữ số nào
  if (!/\d/.test(rawText)) {
    delete mergedSet.minPrice;
    delete mergedSet.maxPrice;
    delete mergedSet.maxPriceExclusive;
    delete mergedSet.minRamGb;
  }

  // Loại bỏ giá trị giá vô lý từ LLM (ví dụ hiểu nhầm "15 triệu" thành 1500 ₫)
  const MIN_PLAUSIBLE_PRICE_VND = 10_000;
  if (typeof mergedSet.minPrice === 'number' && mergedSet.minPrice < MIN_PLAUSIBLE_PRICE_VND) {
    delete mergedSet.minPrice;
  }
  if (typeof mergedSet.maxPrice === 'number' && mergedSet.maxPrice < MIN_PLAUSIBLE_PRICE_VND) {
    delete mergedSet.maxPrice;
    delete mergedSet.maxPriceExclusive;
  }

  // Chống LLM tự đoán category khi câu gốc chỉ nói chung chung "máy" / "sản phẩm" mà không nêu rõ thiết bị
  if (!ruleResult.hasExplicitProductHint) {
    delete mergedSet.category;
  }

  // Chống LLM tự chép lại needs từ ngữ cảnh cũ khi câu mới không nhắc tới nhu cầu sử dụng nào
  if (!ruleResult.hasUseCaseMention) {
    delete mergedSet.needs;
  }

  // Các trường số/danh mục/nhóm con trích xuất tất định từ bộ luật luôn ưu tiên đè lên phỏng đoán của LLM
  const RULE_OVERRIDE_KEYS = new Set(['minPrice', 'maxPrice', 'maxPriceExclusive', 'minRamGb', 'category', 'subType', 'q']);

  for (const [key, val] of Object.entries(ruleResult.set || {})) {
    if (RULE_OVERRIDE_KEYS.has(key) || mergedSet[key] === undefined || mergedSet[key] === null) {
      mergedSet[key] = val;
    } else if (key === 'excludedBrands' && Array.isArray(val)) {
      mergedSet.excludedBrands = Array.from(new Set([...(Array.isArray(mergedSet.excludedBrands) ? mergedSet.excludedBrands : []), ...val]));
    } else if (key === 'needs' && Array.isArray(val)) {
      mergedSet.needs = Array.from(new Set([...(Array.isArray(mergedSet.needs) ? mergedSet.needs : []), ...val]));
    }
  }

  // Làm sạch q đến từ LLM để bỏ từ khóa lặp lại nhóm phụ kiện/hãng (tránh loại nhầm sản phẩm tên tiếng Anh)
  if (!ruleResult.set?.q && typeof mergedSet.q === 'string') {
    const cleanedQ = cleanAssistantQuery(mergedSet.q, {
      subType: mergedSet.subType,
      brand: mergedSet.brand,
    });
    if (cleanedQ) {
      mergedSet.q = cleanedQ;
    } else {
      delete mergedSet.q;
    }
  }

  // Nếu luật nhận diện biên loại trừ "dưới X" thì ưu tiên giữ đúng maxPriceExclusive
  if (ruleResult.set?.maxPriceExclusive === true && mergedSet.maxPrice === ruleResult.set.maxPrice) {
    mergedSet.maxPriceExclusive = true;
  }

  // Không để LLM tự bơm thêm cận đối nghịch khi luật chỉ bắt 1 đầu giá (ví dụ "tầm 1 triệu" không thành "từ 1tr đến 1tr")
  if (ruleResult.set?.maxPrice !== undefined && ruleResult.set?.minPrice === undefined) {
    delete mergedSet.minPrice;
  } else if (ruleResult.set?.minPrice !== undefined && ruleResult.set?.maxPrice === undefined) {
    delete mergedSet.maxPrice;
    delete mergedSet.maxPriceExclusive;
  }

  const mergedClear = Array.from(new Set([...(llmResult?.clear || []), ...(ruleResult.clear || [])])).filter(
    (clearedKey) => !(clearedKey === 'subType' && ruleResult.set?.subType),
  );
  // Xóa khỏi mergedSet mọi khóa đã nằm trong ruleResult.clear (ví dụ "bỏ giới hạn giá")
  for (const clearedKey of ruleResult.clear || []) {
    delete mergedSet[clearedKey];
  }

  const positions =
    Array.isArray(llmResult?.positions) && llmResult.positions.length > 0
      ? llmResult.positions
      : ruleResult.positions || [];
  const quantity = llmResult?.quantity ?? ruleResult.quantity ?? 1;
  // Chỉ reset bộ lọc cũ khi chuyển chủ đề mới và không phải câu lọc tiếp/tinh chỉnh
  const resetFilters = !ruleResult.isRefinement && Boolean(llmResult?.resetFilters || ruleResult.resetFilters);

  // Chống LLM đánh nhầm intent unsupported/chitchat/greet khi bộ luật đã nhận rõ yêu cầu mua sắm sản phẩm
  const hasRuleShoppingSignal = Boolean(
    ruleResult.set?.category ||
      ruleResult.set?.subType ||
      ruleResult.set?.brand ||
      ruleResult.set?.minPrice !== undefined ||
      ruleResult.set?.maxPrice !== undefined,
  );
  let resolvedIntent = llmResult?.intent || ruleResult.quickIntent || 'search';
  if (
    hasRuleShoppingSignal &&
    (resolvedIntent === 'unsupported' || resolvedIntent === 'chitchat' || resolvedIntent === 'greet')
  ) {
    resolvedIntent = 'search';
  }

  return {
    intent: resolvedIntent,
    set: mergedSet,
    clear: mergedClear,
    resetFilters,
    positions,
    quantity,
  };
}

// Tạo lý do ngắn gọn tất định khi chạy fallback không có bước 2 LLM
function buildDeterministicReason(product, isTopPick) {
  const { specs } = extractAllowedSpecs(product.specs);
  const parts = [];
  if (specs['Vi xử lý']) parts.push(`Chip ${specs['Vi xử lý']}`);
  if (specs.RAM) parts.push(`RAM ${specs.RAM}`);
  if (specs.Pin) parts.push(`Pin ${specs.Pin}`);
  if (specs['Màn hình'] && parts.length < 2) parts.push(specs['Màn hình']);

  const highlight = parts.slice(0, 2).join(', ');
  if (isTopPick) {
    return highlight ? `Lựa chọn nổi bật phù hợp tiêu chí (${highlight}).` : 'Lựa chọn nổi bật phù hợp nhất với tiêu chí của bạn.';
  }
  return highlight ? `Đáp ứng tiêu chí tìm kiếm (${highlight}).` : 'Phù hợp với tiêu chí bạn đang tìm.';
}

// Mô tả ngắn gọn các tiêu chí lọc đang áp dụng để phản hồi rõ khi không có sản phẩm khớp
function describeActiveFilters(filters = {}) {
  const parts = [];
  if (filters.category) parts.push(filters.category);
  if (filters.subType && SUBTYPE_LABELS[filters.subType]) {
    const subLabel = SUBTYPE_LABELS[filters.subType];
    if (subLabel.toLowerCase() !== String(filters.category || '').toLowerCase()) {
      parts.push(subLabel);
    }
  }
  if (filters.q) parts.push(`từ khóa "${filters.q}"`);
  if (filters.brand) parts.push(`hãng ${filters.brand}`);
  if (Array.isArray(filters.excludedBrands) && filters.excludedBrands.length > 0) {
    parts.push(`trừ ${filters.excludedBrands.join(', ')}`);
  }
  if (typeof filters.minPrice === 'number' && typeof filters.maxPrice === 'number') {
    parts.push(`từ ${filters.minPrice.toLocaleString('vi-VN')} ₫ đến ${filters.maxPrice.toLocaleString('vi-VN')} ₫`);
  } else if (typeof filters.maxPrice === 'number') {
    const prefix = filters.maxPriceExclusive ? 'dưới' : 'tối đa';
    parts.push(`${prefix} ${filters.maxPrice.toLocaleString('vi-VN')} ₫`);
  } else if (typeof filters.minPrice === 'number') {
    parts.push(`từ ${filters.minPrice.toLocaleString('vi-VN')} ₫`);
  }
  if (typeof filters.minRamGb === 'number') parts.push(`RAM >= ${filters.minRamGb}GB`);
  return parts.join(', ');
}

// Kiểm tra bộ lọc hiện tại đã có ít nhất một tiêu chí cụ thể (nhóm phụ kiện/tablet/màn hình, giá, hãng, RAM, nhu cầu, từ khóa...)
function hasSpecificSearchPreference(filters = {}) {
  const hasSpecificSubType = Boolean(filters.subType && filters.subType !== 'laptop');
  return (
    hasSpecificSubType ||
    typeof filters.minPrice === 'number' ||
    typeof filters.maxPrice === 'number' ||
    Boolean(filters.brand) ||
    (Array.isArray(filters.excludedBrands) && filters.excludedBrands.length > 0) ||
    typeof filters.minRamGb === 'number' ||
    (Array.isArray(filters.needs) && filters.needs.length > 0) ||
    Boolean(filters.sortBy) ||
    Boolean(filters.q) ||
    filters.inStockOnly === true
  );
}

// Áp dụng các bộ lọc hậu truy vấn theo thứ tự: RAM tối thiểu -> nhóm con (lớp 1) -> từ khóa không dấu (lớp 2)
function applyPostQueryFilters(rawProducts, { intent, mergedFilters, effectiveSubType, effectiveQ }) {
  let list = Array.isArray(rawProducts) ? rawProducts : [];

  // Luồng so sánh giữ nguyên các sản phẩm đã chọn rõ ràng, không lọc lại theo minRamGb cũ
  if (intent === 'compare') {
    return list;
  }

  // Lọc bổ sung RAM tối thiểu dựa trên specs.RAM (không suy ra từ SSD/Bộ nhớ)
  if (typeof mergedFilters.minRamGb === 'number') {
    list = list.filter((p) => {
      const { ramGb } = extractAllowedSpecs(p.specs);
      return ramGb !== null && ramGb >= mergedFilters.minRamGb;
    });
  }

  // Lớp 1: lọc nghiêm ngặt theo nhóm con Phụ kiện hoặc Laptop/Tablet/Màn hình
  if (mergedFilters.category === 'Phụ kiện' && effectiveSubType && ACCESSORY_SUBTYPE_KEYS.has(effectiveSubType)) {
    list = filterByAccessorySubType(list, effectiveSubType);
  } else if (mergedFilters.category === 'Laptop') {
    list = filterByLaptopSubType(list, effectiveSubType || 'laptop');
  }

  // Lớp 2: lọc theo từ khóa nhiều từ không dấu (hỗ trợ phụ kiện loại mới và tên model cụ thể)
  if (effectiveQ) {
    list = filterByKeywordTokens(list, effectiveQ);
  }

  return list;
}

// Tạo câu hỏi làm rõ loại thiết bị khi người dùng chưa nêu rõ Điện thoại, Laptop hay Phụ kiện
function buildAskDeviceReply(filters = {}) {
  const existingCriteria = describeActiveFilters(filters);
  if (existingCriteria) {
    return `Bạn đang muốn tìm điện thoại, laptop hay phụ kiện (${existingCriteria}) ạ? Cho mình biết loại thiết bị để mình lọc đúng mẫu phù hợp nhất nhé.`;
  }
  return 'Bạn đang muốn tìm điện thoại, laptop hay phụ kiện ạ? Bạn cho mình biết thêm tầm giá và nhu cầu sử dụng (học tập, làm việc, chơi game, pin trâu...) để mình tư vấn chính xác hơn nhé.';
}

// Tạo câu hỏi làm rõ nhu cầu và tầm giá khi người dùng mới chỉ nêu tên loại thiết bị chung chung
function buildAskNeedsReply(category) {
  if (category === 'Laptop') {
    return 'Bạn muốn tìm Laptop trong tầm giá khoảng bao nhiêu và dùng cho nhu cầu gì (học tập/văn phòng, lập trình, đồ họa/chơi game, hay ưu tiên hãng nào) để mình chọn mẫu phù hợp nhất nhé?';
  }
  if (category === 'Phụ kiện') {
    return 'Bạn đang cần phụ kiện loại nào (tai nghe, chuột, bàn phím, sạc dự phòng, ổ cứng...) và trong tầm giá khoảng bao nhiêu để mình gợi ý đúng mẫu nhé?';
  }
  return 'Bạn muốn tìm Điện thoại trong tầm giá khoảng bao nhiêu và ưu tiên nhu cầu nào (chơi game/cấu hình mạnh, chụp ảnh đẹp, pin trâu, hay thích hãng nào) để mình lọc đúng mẫu cho bạn nhé?';
}

// Tạo bản sao bộ lọc đã gỡ cờ awaitingChoiceNeed để không dính sang các lượt khác
function withoutAwaitingChoiceNeed(filters = {}) {
  if (!filters || typeof filters !== 'object' || !filters.awaitingChoiceNeed) {
    return filters && typeof filters === 'object' ? { ...filters } : {};
  }
  const cleaned = { ...filters };
  delete cleaned.awaitingChoiceNeed;
  return cleaned;
}

// Tạo câu hỏi ngược lại nhu cầu sử dụng gắn đúng tên 2–3 sản phẩm khách đang phân vân
function buildAskChoiceNeedReply(candidates) {
  const names = candidates.map((p) => p.name).filter(Boolean);
  const joinedNames =
    names.length === 2
      ? `${names[0]} và ${names[1]}`
      : `${names.slice(0, -1).join(', ')} và ${names[names.length - 1]}`;

  const combinedLower = names.join(' ').toLowerCase();
  let needHints = 'chơi game/hiệu năng mạnh, chụp ảnh/quay video đẹp, pin trâu, màn hình đẹp hay tiết kiệm ngân sách';
  if (/(?:macbook|thinkpad|laptop|vivobook|zenbook|ideapad|inspiron|xps|pavilion|legion)/i.test(combinedLower)) {
    needHints = 'học tập/văn phòng, lập trình, chơi game/đồ họa, mỏng nhẹ dễ mang theo, pin lâu hay tiết kiệm ngân sách';
  } else if (/(?:tai nghe|airpods|earbuds|loa|chuột|bàn phím|đồng hồ|sạc|ổ cứng|ssd|ốp|hub|pencil)/i.test(combinedLower)) {
    needHints = 'tính năng/chất lượng nổi bật, độ bền/pin, sự gọn nhẹ hay tiết kiệm ngân sách';
  }

  return `Giữa ${joinedNames}, bạn đang ưu tiên nhu cầu nào nhất (${needHints})? Cho mình biết nhu cầu của bạn để mình chọn mẫu chuẩn nhất nhé!`;
}

// Kiểm tra khách có đang chuyển sang chủ đề mới thay vì trả lời nhu cầu chốt mẫu hay không
function isTopicSwitchWhileAwaitingChoice(rawText, rule, candidates) {
  const lower = String(rawText || '').toLowerCase();

  // Từ chối giữ luồng chọn mẫu khi khách hỏi câu ngoài phạm vi mua sắm
  if (/(?:viết\s+thơ|viet\s+tho|bài\s+thơ|bai\s+tho|kể\s+chuyện|ke\s+chuyen|thời\s+tiết|thoi\s+tiet|giải\s+toán|giai\s+toan|làm\s+toán|lam\s+toan|dịch\s+sang|dich\s+sang|viết\s+code|viet\s+code|viết\s+văn|viet\s+van)/i.test(lower)) {
    return true;
  }

  if (rule.isBroadListing || rule.resetFilters) {
    return true;
  }

  // Khách muốn chuyển sang hãng/mẫu khác ngoài danh sách đang phân vân
  if (/(?:hãng\s+khác|hang\s+khac|mẫu\s+khác|mau\s+khac|con\s+khác|con\s+khac|sản\s+phẩm\s+khác|san\s+pham\s+khac|máy\s+khác|may\s+khac)/i.test(lower)) {
    return true;
  }

  // Khách chủ động gõ lệnh tìm kiếm danh mục sản phẩm mới
  if (/(?:tìm|tim|mua|xem|bán|ban|gợi\s+ý|goi\s+y)\s+(?:điện\s+thoại|dien\s+thoai|laptop|phụ\s+kiện|phu\s+kien|tai\s+nghe|chuột|chuot|loa|bàn\s+phím|ban\s+phim|máy\s+tính\s+bảng|may\s+tinh\s+bang|màn\s+hình|man\s+hinh)/i.test(lower)) {
    return true;
  }

  const candidateBrands = new Set(candidates.map((p) => String(p?.brand || '').toLowerCase()).filter(Boolean));
  if (rule.set?.brand && !candidateBrands.has(String(rule.set.brand).toLowerCase())) {
    return true;
  }

  // Khách chuyển sang một nhóm con khác (ví dụ đang chọn điện thoại lại hỏi tai nghe/chuột/laptop)
  if (rule.set?.subType) {
    const matchedSubType =
      ACCESSORY_SUBTYPE_KEYS.has(rule.set.subType)
        ? filterByAccessorySubType(candidates, rule.set.subType)
        : filterByLaptopSubType(candidates, rule.set.subType);
    if (matchedSubType.length === 0) {
      return true;
    }
  }

  return false;
}

// Xếp hạng tất định các mẫu đang phân vân theo nhu cầu, ngân sách và hãng khách vừa nêu (dùng làm đầu vào & fallback)
function rankChoiceCandidatesDeterministic(candidates, rule, rawText = '') {
  const lower = String(rawText || '').toLowerCase();
  const preferredBrand = rule.set?.brand ? String(rule.set.brand).toLowerCase() : null;
  const excludedSet = new Set((rule.set?.excludedBrands || []).map((b) => String(b).toLowerCase()));
  const maxPrice = typeof rule.set?.maxPrice === 'number' ? rule.set.maxPrice : null;
  const minPrice = typeof rule.set?.minPrice === 'number' ? rule.set.minPrice : null;
  const wantsBudget =
    (Array.isArray(rule.set?.needs) && rule.set.needs.includes('budget')) ||
    rule.set?.sortBy === 'price_asc' ||
    /(?:rẻ\s+hơn|re\s+hon|tiết\s+kiệm|tiet\s+kiem|giá\s+rẻ|gia\s+re|ngân\s+sách|ngan\s+sach|hạn\s+chế|han\s+che|sinh\s+viên|sinh\s+vien|giá\s+tốt|gia\s+tot)/i.test(lower);
  const wantsCameraOrPremium =
    /(?:chụp\s+ảnh|chup\s+anh|chụp\s+hình|chup\s+hinh|camera|quay\s+phim|quay\s+video|cao\s+cấp|cao\s+cap|sang\s+trọng|sang\s+trong|nhỏ\s+gọn|nho\s+gon|hệ\s+sinh\s+thái|he\s+sinh\s+thai)/i.test(lower);

  const baseFilters = {
    needs: Array.isArray(rule.set?.needs) ? rule.set.needs : [],
    sortBy: wantsBudget ? 'price_asc' : rule.set?.sortBy || null,
  };
  const baseRanked = rankProductsDeterministic(candidates, baseFilters);
  const baseRankIndex = new Map(baseRanked.map((p, idx) => [String(p._id), idx]));

  const scored = candidates.map((product) => {
    const price = Number(product.price) || 0;
    const brandLower = String(product.brand || '').toLowerCase();
    let score = 0;

    if (product.isActive === true && Number(product.stock) > 0) score += 20;
    if (preferredBrand && brandLower === preferredBrand) score += 50;
    if (excludedSet.has(brandLower)) score -= 50;
    if (maxPrice !== null) {
      score += price <= maxPrice ? 40 : -20;
    }
    if (minPrice !== null && price >= minPrice) {
      score += 15;
    }
    if (wantsBudget) {
      score -= Math.round(price / 2_000_000);
    } else if (wantsCameraOrPremium && price >= 20_000_000) {
      score += 10;
    }

    return {
      product,
      score,
      baseIndex: baseRankIndex.get(String(product._id)) ?? 99,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.baseIndex - b.baseIndex;
  });

  return scored.map((entry) => entry.product);
}

// Ghi log metadata tối giản phục vụ vận hành (tuyệt đối không ghi nội dung chat, inputHash hay PII)
function logChatMetadata(meta) {
  if (process.env.NODE_ENV === 'test') return;
  console.info('[chat]', JSON.stringify(meta));
}

// Tạo danh sách ID sản phẩm mục tiêu từ vị trí người dùng nhắc đến (không fallback sai sản phẩm khi vị trí vượt quá danh sách)
function resolveTargetIdsByPositions(positions, lastShownIds, fallbackProductId) {
  const shown = Array.isArray(lastShownIds) ? lastShownIds : [];
  if (Array.isArray(positions) && positions.length > 0) {
    const picked = [];
    for (const pos of positions) {
      const target = shown[pos - 1];
      if (typeof target !== 'string') {
        return [];
      }
      picked.push(target);
    }
    return Array.from(new Set(picked));
  }
  if (fallbackProductId) return [fallbackProductId];
  return shown.slice(0, 3);
}

// Chạy suy luận Hybrid RAG 2 bước (hoàn toàn ngoài transaction MongoDB)
async function executeChatInference({
  input,
  user,
  prevFilters,
  lastShownIds,
  pageProductId,
  chatConfig,
  chatAdapter,
  limiter,
  externalSignal,
  checkedAt,
}) {
  const rule = extractRuleFilters(input.text);
  const cleanPrevFilters = withoutAwaitingChoiceNeed(prevFilters);
  const isAwaitingChoiceNeed = Boolean(prevFilters?.awaitingChoiceNeed);

  if (rule.quickIntent === 'reset') {
    return {
      intent: 'reset',
      reply: 'Mình đã đặt lại bộ lọc tìm kiếm. Bạn muốn tìm điện thoại, laptop hay phụ kiện nào?',
      cards: [],
      comparison: null,
      cartPreview: null,
      action: null,
      degraded: false,
      errorCode: null,
      nextFilters: {},
      nextLastShownIds: [],
    };
  }

  if (rule.quickIntent === 'greet') {
    return {
      intent: 'greet',
      reply:
        'Chào bạn! Mình là trợ lý mua sắm TechStore. Bạn muốn tìm điện thoại, laptop, phụ kiện theo tầm giá hay so sánh sản phẩm nào?',
      cards: [],
      comparison: null,
      cartPreview: null,
      action: null,
      degraded: false,
      errorCode: null,
      nextFilters: cleanPrevFilters,
      nextLastShownIds: lastShownIds,
    };
  }

  if (rule.quickIntent === 'my_orders') {
    const reply = user
      ? 'Mình đang mở danh sách đơn hàng gần đây của bạn.'
      : 'Bạn cần đăng nhập tài khoản khách hàng để xem tình trạng đơn hàng của mình.';
    return {
      intent: 'my_orders',
      reply,
      cards: [],
      comparison: null,
      cartPreview: null,
      action: { type: 'show_orders', authenticated: Boolean(user) },
      degraded: false,
      errorCode: null,
      nextFilters: cleanPrevFilters,
      nextLastShownIds: lastShownIds,
    };
  }

  if (rule.quickIntent === 'policy') {
    return {
      intent: 'policy',
      reply:
        'Hiện tại mình chưa có nguồn tài liệu chính sách bảo hành/đổi trả/vận chuyển chính thức để xác nhận. Bạn vui lòng kiểm tra trực tiếp trên trang cửa hàng hoặc liên hệ bộ phận hỗ trợ nhé.',
      cards: [],
      comparison: null,
      cartPreview: null,
      action: null,
      degraded: false,
      errorCode: null,
      nextFilters: cleanPrevFilters,
      nextLastShownIds: lastShownIds,
    };
  }

  // Xử lý nhanh yêu cầu thêm vào giỏ khi xác định rõ sản phẩm mục tiêu hoặc hỏi lại khi thiếu vị trí
  if (rule.quickIntent === 'cart_preview') {
    const targetIds = resolveTargetIdsByPositions(rule.positions, lastShownIds, pageProductId);
    if (rule.positions.length > 0 && targetIds.length === 0) {
      return {
        intent: 'cart_preview',
        reply:
          lastShownIds.length > 0
            ? `Hiện chỉ có ${lastShownIds.length} sản phẩm trong danh sách vừa gợi ý. Bạn muốn thêm mẫu nào vào giỏ?`
            : 'Mình chưa thấy sản phẩm nào được gợi ý trước đó. Bạn cho mình biết tên hoặc mẫu muốn thêm vào giỏ nhé.',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded: false,
        errorCode: null,
        nextFilters: cleanPrevFilters,
        nextLastShownIds: lastShownIds,
      };
    }
    if (targetIds.length > 0) {
      const targetId = targetIds[0];
      const found = await findPublicForAssistant({ productIds: [targetId], limit: 1 });
      if (found.length > 0) {
        const product = found[0];
        const card = buildProductCard(product, { isTopPick: true, reason: 'Sản phẩm bạn chọn để thêm vào giỏ.', checkedAt });
        const cartPreview = {
          productId: card.productId,
          name: card.name,
          slug: card.slug,
          price: card.price,
          available: card.available,
          image: card.image,
          quantity: rule.quantity || 1,
          checkedAt,
        };
        return {
          intent: 'cart_preview',
          reply: card.available
            ? `Mình đã chuẩn bị sẵn "${card.name}" (SL: ${cartPreview.quantity}). Bạn kiểm tra lại giá và bấm xác nhận để thêm vào giỏ nhé.`
            : `Sản phẩm "${card.name}" hiện đang hết hàng nên chưa thể thêm vào giỏ.`,
          cards: [card],
          comparison: null,
          cartPreview,
          action: null,
          degraded: false,
          errorCode: null,
          nextFilters: cleanPrevFilters,
          nextLastShownIds: lastShownIds.length > 0 ? lastShownIds : [card.productId],
        };
      }
    }
  }

  // Xử lý nhanh yêu cầu so sánh theo vị trí khi không nêu tên cụ thể và đã có ít nhất 2 sản phẩm trong ngữ cảnh
  const hasNamedCompareTargets = Array.isArray(rule.compareTargets) && rule.compareTargets.length >= 2;
  if (rule.quickIntent === 'compare' && !hasNamedCompareTargets && lastShownIds.length >= 2) {
    const targetIds =
      rule.positions.length >= 2
        ? resolveTargetIdsByPositions(rule.positions, lastShownIds, null)
        : lastShownIds.slice(0, 2);
    if (targetIds.length >= 2) {
      const found = await findPublicForAssistant({ productIds: targetIds, limit: 3 });
      const byId = new Map(found.map((p) => [String(p._id), p]));
      const ordered = targetIds.map((id) => byId.get(id)).filter(Boolean);
      if (ordered.length >= 2) {
        const comparison = compareProducts(ordered);
        const cards = ordered.map((p, idx) =>
          buildProductCard(p, { isTopPick: idx === 0, reason: buildDeterministicReason(p, idx === 0), checkedAt }),
        );
        return {
          intent: 'compare',
          reply: `Dưới đây là bảng so sánh chi tiết giữa ${ordered.length} sản phẩm bạn chọn.`,
          cards,
          comparison,
          cartPreview: null,
          action: null,
          degraded: false,
          errorCode: null,
          nextFilters: cleanPrevFilters,
          nextLastShownIds: ordered.map((p) => String(p._id)),
        };
      }
    }
  }

  // Lượt 1 luồng tư vấn chọn mẫu: khách hỏi "nên chọn cái nào" nhưng chưa nêu nhu cầu -> hỏi lại nhu cầu gắn đúng tên các mẫu đang xem
  if (rule.isChoiceAdvice && !isAwaitingChoiceNeed && !rule.hasChoiceCriteria) {
    if (lastShownIds.length >= 2) {
      const found = await findPublicForAssistant({ productIds: lastShownIds, limit: 3 });
      const byId = new Map(found.map((p) => [String(p._id), p]));
      const orderedCandidates = lastShownIds.map((id) => byId.get(id)).filter(Boolean);
      if (orderedCandidates.length >= 2) {
        return {
          intent: 'recommend',
          reply: buildAskChoiceNeedReply(orderedCandidates),
          cards: [],
          comparison: null,
          cartPreview: null,
          action: null,
          degraded: false,
          errorCode: null,
          nextFilters: { ...cleanPrevFilters, awaitingChoiceNeed: true },
          nextLastShownIds: orderedCandidates.map((p) => String(p._id)),
        };
      }
    }
    return {
      intent: 'recommend',
      reply:
        'Mình chưa thấy các mẫu bạn đang phân vân. Bạn hãy nêu tên 2 sản phẩm muốn so sánh hoặc cho mình biết loại thiết bị và tầm giá để mình tư vấn chọn giúp nhé!',
      cards: [],
      comparison: null,
      cartPreview: null,
      action: null,
      degraded: false,
      errorCode: null,
      nextFilters: cleanPrevFilters,
      nextLastShownIds: lastShownIds,
    };
  }

  // Chuẩn bị luồng chốt 1 lựa chọn chuẩn nhất khi khách trả lời nhu cầu (lượt 2) hoặc nêu sẵn nhu cầu ngay lúc hỏi chọn mẫu
  let choiceCandidates = null;
  if (lastShownIds.length >= 2 && (isAwaitingChoiceNeed || (rule.isChoiceAdvice && rule.hasChoiceCriteria))) {
    const found = await findPublicForAssistant({ productIds: lastShownIds, limit: 3 });
    const byId = new Map(found.map((p) => [String(p._id), p]));
    const orderedCandidates = lastShownIds.map((id) => byId.get(id)).filter(Boolean);
    if (orderedCandidates.length >= 2) {
      const switchedTopic =
        isAwaitingChoiceNeed && isTopicSwitchWhileAwaitingChoice(input.text, rule, orderedCandidates);
      if (!switchedTopic) {
        choiceCandidates = orderedCandidates;
      }
    }
  }

  const adapter = chatAdapter || createOllamaAdapter(chatConfig);
  const deadline = createDeadlineController(chatConfig.timeoutMs, externalSignal);
  let degraded = false;
  let errorCode = null;

  try {
    // Lượt 2 luồng tư vấn chọn mẫu: phân tích đúng nhu cầu trên 2–3 mẫu đang phân vân và chốt 1 mẫu chuẩn nhất
    if (choiceCandidates) {
      const rankedChoice = rankChoiceCandidatesDeterministic(choiceCandidates, rule, input.text);
      const candidateMap = new Map(rankedChoice.map((p) => [String(p._id), p]));
      let winner = rankedChoice[0];
      let winnerReason = buildDeterministicReason(winner, true);
      let summary = `Dựa trên nhu cầu của bạn, bạn nên chọn ${winner.name} (${Number(winner.price).toLocaleString('vi-VN')} ₫) vì phù hợp nhất trong các mẫu đang so sánh.`;

      const choiceFiltersForLlm = {
        ...cleanPrevFilters,
        ...(Array.isArray(rule.set?.needs) && rule.set.needs.length > 0 ? { needs: rule.set.needs } : {}),
        ...(typeof rule.set?.maxPrice === 'number' ? { maxPrice: rule.set.maxPrice } : {}),
        ...(typeof rule.set?.minPrice === 'number' ? { minPrice: rule.set.minPrice } : {}),
        ...(rule.set?.sortBy ? { sortBy: rule.set.sortBy } : {}),
      };

      if (deadline.remainingMs() > MIN_STEP2_BUDGET_MS) {
        try {
          const llmCandidates = rankedChoice.map(toLlmCandidate);
          const rawStep2 = await limiter.run(
            () =>
              adapter.rankAndExplain({
                text: input.text,
                intent: 'recommend',
                filters: choiceFiltersForLlm,
                candidates: llmCandidates,
                choiceMode: true,
                signal: deadline.signal,
              }),
            deadline.signal,
          );
          const parsedStep2 = rankAndExplainOutputSchema.safeParse(rawStep2);
          if (!parsedStep2.success) {
            degraded = true;
            errorCode = 'STEP2_SCHEMA_INVALID';
          } else {
            const { topPickId, orderedIds, summary: rawSummary, reasons } = parsedStep2.data;
            const reasonKeys = Object.keys(reasons || {});
            const allReasonKeysValid =
              reasonKeys.length <= rankedChoice.length && reasonKeys.every((id) => candidateMap.has(id));
            const allIdsValid =
              candidateMap.has(topPickId) && orderedIds.every((id) => candidateMap.has(id)) && allReasonKeysValid;

            if (!allIdsValid) {
              degraded = true;
              errorCode = 'STEP2_HALLUCINATED_ID';
            } else {
              winner = candidateMap.get(topPickId);
              summary = sanitizeDescription(rawSummary, 500) || summary;
              if (typeof reasons[topPickId] === 'string' && reasons[topPickId].trim()) {
                winnerReason = sanitizeDescription(reasons[topPickId], 240);
              }
            }
          }
        } catch (err) {
          if (externalSignal?.aborted) {
            throw new AppError(499, 'REQUEST_ABORTED', 'Yêu cầu đã bị hủy');
          }
          if (err instanceof AppError && (err.status === 429 || err.status === 499)) {
            throw err;
          }
          degraded = true;
          errorCode = err?.code || 'STEP2_FAILED';
        }
      }

      const winnerId = String(winner._id);
      const winnerCard = buildProductCard(winner, {
        isTopPick: true,
        reason: winnerReason,
        checkedAt,
      });
      // Đưa mẫu thắng cuộc lên đầu lastShownIds nhưng vẫn giữ các mẫu còn lại để khách có thể hỏi đổi nhu cầu ở lượt sau
      const nextLastShownIds = [
        winnerId,
        ...choiceCandidates.map((p) => String(p._id)).filter((id) => id !== winnerId),
      ].slice(0, 3);

      return {
        intent: 'recommend',
        reply: summary,
        cards: [winnerCard],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: cleanPrevFilters,
        nextLastShownIds,
      };
    }

    // Bước 1: bỏ qua LLM bước 1 khi người dùng đã nêu rõ tên 2–3 sản phẩm cần so sánh để tiết kiệm thời gian và tránh đoán sai
    let extracted = null;
    if (hasNamedCompareTargets) {
      extracted = {
        intent: 'compare',
        set: {},
        clear: [],
        resetFilters: false,
        positions: [],
        quantity: 1,
      };
    } else {
      try {
        const rawStep1 = await limiter.run(
          () =>
            adapter.extractIntent({
              text: input.text,
              currentFilters: cleanPrevFilters,
              hasLastShown: lastShownIds.length > 0,
              pageProductId,
              signal: deadline.signal,
            }),
          deadline.signal,
        );
        const parsedStep1 = extractIntentOutputSchema.safeParse(rawStep1);
        if (parsedStep1.success) {
          extracted = supplementExtractedWithRules(parsedStep1.data, rule, input.text);
        } else {
          degraded = true;
          errorCode = 'STEP1_SCHEMA_INVALID';
        }
      } catch (err) {
        if (externalSignal?.aborted) {
          throw new AppError(499, 'REQUEST_ABORTED', 'Yêu cầu đã bị hủy');
        }
        if (err instanceof AppError && (err.status === 429 || err.status === 499)) {
          throw err;
        }
        if (deadline.remainingMs() <= 0 || err?.code === 'CHAT_TIMEOUT') {
          throw new AppError(504, 'CHAT_TIMEOUT', 'Trợ lý phản hồi quá thời gian cho phép');
        }
        degraded = true;
        errorCode = err?.code || 'STEP1_FAILED';
      }
    }

    if (externalSignal?.aborted) {
      throw new AppError(499, 'REQUEST_ABORTED', 'Yêu cầu đã bị hủy');
    }

    if (!extracted) {
      extracted = supplementExtractedWithRules(null, rule, input.text);
    }

    const intent = extracted.intent;

    if (intent === 'reset') {
      return {
        intent: 'reset',
        reply: 'Mình đã đặt lại bộ lọc tìm kiếm. Bạn muốn tìm sản phẩm nào tiếp theo?',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: {},
        nextLastShownIds: [],
      };
    }

    if (intent === 'my_orders') {
      return {
        intent: 'my_orders',
        reply: user
          ? 'Mình đang mở danh sách đơn hàng gần đây của bạn.'
          : 'Bạn cần đăng nhập tài khoản khách hàng để xem tình trạng đơn hàng của mình.',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: { type: 'show_orders', authenticated: Boolean(user) },
        degraded,
        errorCode,
        nextFilters: cleanPrevFilters,
        nextLastShownIds: lastShownIds,
      };
    }

    if (intent === 'policy') {
      return {
        intent: 'policy',
        reply:
          'Hiện tại mình chưa có nguồn tài liệu chính sách bảo hành/đổi trả/vận chuyển chính thức để xác nhận. Bạn vui lòng liên hệ bộ phận hỗ trợ của cửa hàng nhé.',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: cleanPrevFilters,
        nextLastShownIds: lastShownIds,
      };
    }

    if (intent === 'greet' || intent === 'chitchat') {
      return {
        intent,
        reply:
          'Chào bạn! Mình là trợ lý mua sắm TechStore. Bạn có thể hỏi tìm điện thoại, laptop, phụ kiện theo tầm giá hoặc so sánh các mẫu đang quan tâm nhé.',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: cleanPrevFilters,
        nextLastShownIds: lastShownIds,
      };
    }

    if (intent === 'unsupported') {
      return {
        intent: 'unsupported',
        reply:
          'Mình là trợ lý mua sắm TechStore nên chỉ hỗ trợ tìm kiếm, so sánh điện thoại, laptop, phụ kiện và kiểm tra đơn hàng tại cửa hàng nhé.',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: cleanPrevFilters,
        nextLastShownIds: lastShownIds,
      };
    }

    // Xử lý câu hỏi về sản phẩm đang xem (FR06)
    if (intent === 'product_detail' && (pageProductId || lastShownIds.length > 0)) {
      const targetId = pageProductId || lastShownIds[0];
      const found = await findPublicForAssistant({ productIds: [targetId], limit: 1 });
      if (found.length > 0) {
        const product = found[0];
        const card = buildProductCard(product, {
          isTopPick: true,
          reason: buildDeterministicReason(product, true),
          checkedAt,
        });
        return {
          intent: 'product_detail',
          reply: `Thông tin mới nhất về "${card.name}": giá ${card.price.toLocaleString('vi-VN')} ₫, hiện ${card.available ? 'còn hàng' : 'hết hàng'}.`,
          cards: [card],
          comparison: null,
          cartPreview: null,
          action: null,
          degraded,
          errorCode,
          nextFilters: cleanPrevFilters,
          nextLastShownIds: [card.productId],
        };
      }
    }

    // Xử lý yêu cầu thêm vào giỏ sau bước 1
    if (intent === 'cart_preview') {
      const targetIds = resolveTargetIdsByPositions(extracted.positions, lastShownIds, pageProductId);
      if (extracted.positions.length > 0 && targetIds.length === 0) {
        return {
          intent: 'cart_preview',
          reply:
            lastShownIds.length > 0
              ? `Hiện chỉ có ${lastShownIds.length} sản phẩm trong danh sách vừa gợi ý. Bạn muốn thêm mẫu nào vào giỏ?`
              : 'Mình chưa xác định được sản phẩm bạn muốn thêm. Bạn hãy nêu tên hoặc tìm sản phẩm trước nhé.',
          cards: [],
          comparison: null,
          cartPreview: null,
          action: null,
          degraded,
          errorCode,
          nextFilters: cleanPrevFilters,
          nextLastShownIds: lastShownIds,
        };
      }
      if (targetIds.length > 0) {
        const found = await findPublicForAssistant({ productIds: [targetIds[0]], limit: 1 });
        if (found.length > 0) {
          const card = buildProductCard(found[0], {
            isTopPick: true,
            reason: 'Sản phẩm bạn chọn để thêm vào giỏ.',
            checkedAt,
          });
          const quantity = extracted.quantity || 1;
          return {
            intent: 'cart_preview',
            reply: card.available
              ? `Mình đã chuẩn bị sẵn "${card.name}" (SL: ${quantity}). Bạn kiểm tra lại giá và xác nhận để thêm vào giỏ nhé.`
              : `Sản phẩm "${card.name}" hiện đang hết hàng nên chưa thể thêm vào giỏ.`,
            cards: [card],
            comparison: null,
            cartPreview: {
              productId: card.productId,
              name: card.name,
              slug: card.slug,
              price: card.price,
              available: card.available,
              image: card.image,
              quantity,
              checkedAt,
            },
            action: null,
            degraded,
            errorCode,
            nextFilters: cleanPrevFilters,
            nextLastShownIds: lastShownIds.length > 0 ? lastShownIds : [card.productId],
          };
        }
      }
    }

    // Gộp bộ lọc mới với bộ lọc trước đó (tự reset khi chuyển sang chủ đề mới độc lập)
    const mergedFilters = mergeFilters(prevFilters, extracted.set, extracted.clear, {
      resetPrevious: Boolean(extracted.resetFilters),
    });

    // Hỏi lại khách hàng trước khi gợi ý nếu chưa rõ loại thiết bị hoặc chưa nêu nhu cầu/tầm giá
    if (intent === 'search' || intent === 'recommend') {
      const missingDevice = !mergedFilters.category && !mergedFilters.brand && !mergedFilters.q;
      if (missingDevice) {
        return {
          intent,
          reply: buildAskDeviceReply(mergedFilters),
          cards: [],
          comparison: null,
          cartPreview: null,
          action: null,
          degraded,
          errorCode,
          nextFilters: mergedFilters,
          nextLastShownIds: [],
        };
      }

      const missingNeeds =
        Boolean(mergedFilters.category) &&
        !rule.isBroadListing &&
        !rule.hasUseCaseMention &&
        !hasSpecificSearchPreference(mergedFilters);
      if (missingNeeds) {
        return {
          intent,
          reply: buildAskNeedsReply(mergedFilters.category),
          cards: [],
          comparison: null,
          cartPreview: null,
          action: null,
          degraded,
          errorCode,
          nextFilters: mergedFilters,
          nextLastShownIds: [],
        };
      }
    }

    // Truy vấn danh mục sản phẩm công khai từ MongoDB theo tiêu chí cứng (từ khóa q lọc thông minh ở lớp 2)
    const inStockOnly = mergedFilters.inStockOnly !== undefined ? Boolean(mergedFilters.inStockOnly) : true;
    const effectiveSubType = mergedFilters.subType || rule.accessorySubType || rule.laptopSubType || null;
    const effectiveQ = typeof mergedFilters.q === 'string' && mergedFilters.q.trim() ? mergedFilters.q.trim() : undefined;

    let products = [];
    if (intent === 'compare' && hasNamedCompareTargets) {
      // Tìm từng sản phẩm khớp theo tên trong danh mục thật để so sánh chính xác hoặc báo trung thực khi thiếu mẫu
      const allActiveProducts = await findPublicForAssistant({ inStockOnly: false });
      const matchedProducts = [];
      const matchedIds = new Set();
      const missingEntries = [];

      for (const targetName of rule.compareTargets) {
        const { match, closest } = findBestProductMatchForQuery(allActiveProducts, targetName);
        if (match && !matchedIds.has(String(match._id))) {
          matchedIds.add(String(match._id));
          matchedProducts.push(match);
        } else if (!match) {
          missingEntries.push({ targetName, closest });
        }
      }

      // Khi có sản phẩm người dùng hỏi chưa tồn tại trong shop, báo thẳng trung thực và gợi ý mẫu gần nhất
      if (missingEntries.length > 0) {
        const missingDescriptions = missingEntries.map(({ targetName, closest }) =>
          closest
            ? `"${targetName}" (mẫu gần nhất hiện có: ${closest.name})`
            : `"${targetName}"`,
        );
        const suggestedProducts = [...matchedProducts];
        for (const { closest } of missingEntries) {
          if (closest && !suggestedProducts.some((p) => String(p._id) === String(closest._id))) {
            suggestedProducts.push(closest);
          }
        }
        const previewCards = suggestedProducts.slice(0, 3).map((p, idx) =>
          buildProductCard(p, {
            isTopPick: idx === 0,
            reason: buildDeterministicReason(p, idx === 0),
            checkedAt,
          }),
        );
        const followUpHint =
          previewCards.length >= 2
            ? ` Bạn có muốn mình so sánh ${previewCards[0].name} và ${previewCards[1].name} không?`
            : ' Bạn thử kiểm tra lại tên sản phẩm hoặc chọn từ danh mục hiện có nhé.';
        return {
          intent: 'compare',
          reply: `Hiện cửa hàng chưa có sản phẩm ${missingDescriptions.join(', ')}.${followUpHint}`,
          cards: previewCards,
          comparison: null,
          cartPreview: null,
          action: null,
          degraded,
          errorCode,
          nextFilters: cleanPrevFilters,
          nextLastShownIds: previewCards.map((c) => c.productId),
        };
      }

      products = matchedProducts;
    } else if (intent === 'compare' && lastShownIds.length >= 2) {
      const targetIds = resolveTargetIdsByPositions(extracted.positions, lastShownIds, null);
      const idsToLoad = targetIds.length >= 2 ? targetIds : lastShownIds.slice(0, 3);
      const loaded = await findPublicForAssistant({ productIds: idsToLoad, limit: 3 });
      const byId = new Map(loaded.map((p) => [String(p._id), p]));
      products = idsToLoad.map((id) => byId.get(id)).filter(Boolean);
    } else if (intent === 'compare') {
      // Không có đủ 2 sản phẩm mục tiêu để so sánh: hướng dẫn rõ thay vì bốc đại sản phẩm khác
      return {
        intent: 'compare',
        reply:
          'Bạn hãy nêu rõ tên 2 sản phẩm muốn so sánh (ví dụ: "so sánh iPhone 15 Pro Max và POCO F6 Pro") hoặc tìm danh sách sản phẩm trước rồi chọn nhé.',
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: cleanPrevFilters,
        nextLastShownIds: lastShownIds,
      };
    } else {
      products = await findPublicForAssistant({
        category: mergedFilters.category,
        brand: mergedFilters.brand,
        excludedBrands: mergedFilters.excludedBrands,
        minPrice: mergedFilters.minPrice,
        maxPrice: mergedFilters.maxPrice,
        maxPriceExclusive: mergedFilters.maxPriceExclusive === true,
        inStockOnly,
      });
    }

    products = applyPostQueryFilters(products, {
      intent,
      mergedFilters,
      effectiveSubType,
      effectiveQ,
    });

    // Dự phòng liên danh mục cho lớp 2 chỉ khi chưa thuộc Phụ kiện (tránh nhảy sang Laptop khi tìm phụ kiện mới)
    const allowCrossCategoryFallback =
      intent !== 'compare' &&
      Boolean(effectiveQ) &&
      Boolean(mergedFilters.category) &&
      mergedFilters.category !== 'Phụ kiện' &&
      !effectiveSubType;

    if (products.length === 0 && allowCrossCategoryFallback) {
      const crossCategoryCandidates = await findPublicForAssistant({
        brand: mergedFilters.brand,
        excludedBrands: mergedFilters.excludedBrands,
        minPrice: mergedFilters.minPrice,
        maxPrice: mergedFilters.maxPrice,
        maxPriceExclusive: mergedFilters.maxPriceExclusive === true,
        inStockOnly,
      });
      products = applyPostQueryFilters(crossCategoryCandidates, {
        intent,
        mergedFilters: { ...mergedFilters, category: undefined },
        effectiveSubType: null,
        effectiveQ,
      });
    }

    if (products.length === 0) {
      const filterDesc = describeActiveFilters(mergedFilters);
      let priceHint = '';

      // Khi không khớp do ràng buộc giá, tìm mức giá gần nhất cùng nhóm để gợi ý trung thực thay vì trả sản phẩm sai loại
      const hasPriceBound = typeof mergedFilters.minPrice === 'number' || typeof mergedFilters.maxPrice === 'number';
      if (intent !== 'compare' && hasPriceBound && (mergedFilters.category || effectiveSubType || effectiveQ)) {
        let relaxedRaw = await findPublicForAssistant({
          category: mergedFilters.category,
          brand: mergedFilters.brand,
          excludedBrands: mergedFilters.excludedBrands,
          inStockOnly,
        });
        let relaxedMatches = applyPostQueryFilters(relaxedRaw, {
          intent,
          mergedFilters,
          effectiveSubType,
          effectiveQ,
        });
        if (relaxedMatches.length === 0 && allowCrossCategoryFallback) {
          relaxedRaw = await findPublicForAssistant({
            brand: mergedFilters.brand,
            excludedBrands: mergedFilters.excludedBrands,
            inStockOnly,
          });
          relaxedMatches = applyPostQueryFilters(relaxedRaw, {
            intent,
            mergedFilters: { ...mergedFilters, category: undefined },
            effectiveSubType: null,
            effectiveQ,
          });
        }
        if (relaxedMatches.length > 0) {
          const sortedByPrice = [...relaxedMatches].sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
          const targetLabel =
            (effectiveSubType && SUBTYPE_LABELS[effectiveSubType]) ||
            (effectiveQ ? `"${effectiveQ}"` : mergedFilters.category || 'sản phẩm');
          if (typeof mergedFilters.maxPrice === 'number') {
            const cheapest = sortedByPrice[0];
            priceHint = ` Mẫu ${targetLabel} có giá thấp nhất hiện tại là ${cheapest.name} (${Number(cheapest.price).toLocaleString('vi-VN')} ₫).`;
          } else {
            const highest = sortedByPrice[sortedByPrice.length - 1];
            priceHint = ` Mẫu ${targetLabel} có giá cao nhất hiện tại là ${highest.name} (${Number(highest.price).toLocaleString('vi-VN')} ₫).`;
          }
        }
      }

      const emptyReply = filterDesc
        ? `Hiện không tìm thấy sản phẩm nào khớp với tiêu chí (${filterDesc}).${priceHint} Bạn thử nới lỏng tầm giá, đổi hãng hoặc nhắn "reset" để tìm lại nhé.`
        : 'Hiện không tìm thấy sản phẩm nào khớp hoàn toàn với tiêu chí của bạn. Bạn thử nới lỏng tầm giá hoặc đổi hãng xem nhé.';
      // Không lưu dính bộ lọc không ra kết quả vào ngữ cảnh để tránh làm kẹt các lượt hỏi tiếp theo
      const safeNextFilters = lastShownIds.length > 0 ? cleanPrevFilters : {};
      return {
        intent,
        reply: emptyReply,
        cards: [],
        comparison: null,
        cartPreview: null,
        action: null,
        degraded,
        errorCode,
        nextFilters: safeNextFilters,
        nextLastShownIds: lastShownIds,
      };
    }

    // Xếp hạng tất định và rút gọn tối đa 8 ứng viên để gửi sang bước 2 LLM
    const rankedAll = rankProductsDeterministic(products, mergedFilters);
    const topCandidates = rankedAll.slice(0, 8);
    const candidateMap = new Map(topCandidates.map((p) => [String(p._id), p]));

    let selectedProducts = topCandidates.slice(0, 3);
    let summary =
      selectedProducts.length === 1
        ? 'Mình tìm thấy 1 sản phẩm phù hợp nhất với yêu cầu của bạn.'
        : `Mình tìm thấy ${selectedProducts.length} sản phẩm phù hợp nhất từ danh mục cửa hàng.`;
    let reasonsById = {};
    let comparisonNote = null;

    // Bước 2: gọi LLM xếp hạng và giải thích khi có >= 2 ứng viên và còn đủ thời gian
    const shouldCallStep2 =
      (intent === 'search' || intent === 'recommend' || intent === 'compare') &&
      topCandidates.length >= 2 &&
      deadline.remainingMs() > MIN_STEP2_BUDGET_MS;

    if (shouldCallStep2) {
      try {
        const llmCandidates = topCandidates.map(toLlmCandidate);
        const rawStep2 = await limiter.run(
          () =>
            adapter.rankAndExplain({
              text: input.text,
              intent,
              filters: mergedFilters,
              candidates: llmCandidates,
              signal: deadline.signal,
            }),
          deadline.signal,
        );
        const parsedStep2 = rankAndExplainOutputSchema.safeParse(rawStep2);
        if (!parsedStep2.success) {
          degraded = true;
          errorCode = 'STEP2_SCHEMA_INVALID';
        } else {
          const { topPickId, orderedIds, summary: rawSummary, reasons, comparisonNote: rawNote } = parsedStep2.data;
          const reasonKeys = Object.keys(reasons || {});
          const allReasonKeysValid =
            reasonKeys.length <= topCandidates.length && reasonKeys.every((id) => candidateMap.has(id));
          const allIdsValid =
            candidateMap.has(topPickId) && orderedIds.every((id) => candidateMap.has(id)) && allReasonKeysValid;
          const dedupedIds = allIdsValid ? Array.from(new Set([topPickId, ...orderedIds])).slice(0, 3) : [];
          const hasEnoughForCompare = intent !== 'compare' || dedupedIds.length >= 2;

          if (!allIdsValid || !hasEnoughForCompare) {
            degraded = true;
            errorCode = !allIdsValid ? 'STEP2_HALLUCINATED_ID' : 'STEP2_COMPARE_TOO_FEW';
          } else {
            selectedProducts = dedupedIds.map((id) => candidateMap.get(id)).filter(Boolean);
            summary = sanitizeDescription(rawSummary, 500) || summary;
            for (const id of dedupedIds) {
              if (typeof reasons[id] === 'string' && reasons[id].trim()) {
                reasonsById[id] = sanitizeDescription(reasons[id], 240);
              }
            }
            if (typeof rawNote === 'string' && rawNote.trim()) {
              comparisonNote = sanitizeDescription(rawNote, 320);
            }
          }
        }
      } catch (err) {
        if (externalSignal?.aborted) {
          throw new AppError(499, 'REQUEST_ABORTED', 'Yêu cầu đã bị hủy');
        }
        if (err instanceof AppError && (err.status === 429 || err.status === 499)) {
          throw err;
        }
        degraded = true;
        errorCode = err?.code || 'STEP2_FAILED';
      }
    }

    // Dựng lại thẻ sản phẩm hoàn toàn từ bản ghi MongoDB thật (chỉ 1 isTopPick: true)
    const cards = selectedProducts.map((product, index) => {
      const id = String(product._id);
      const isTopPick = index === 0;
      const reason = reasonsById[id] || buildDeterministicReason(product, isTopPick);
      return buildProductCard(product, { isTopPick, reason, checkedAt });
    });

    const comparison = intent === 'compare' && selectedProducts.length >= 2 ? compareProducts(selectedProducts) : null;
    if (comparison && comparisonNote) {
      comparison.note = comparisonNote;
    }

    return {
      intent,
      reply: summary,
      cards,
      comparison,
      cartPreview: null,
      action: null,
      degraded,
      errorCode,
      nextFilters: mergedFilters,
      nextLastShownIds: cards.map((c) => c.productId).slice(0, 3),
    };
  } finally {
    deadline.cleanup();
  }
}

// Dựng phản hồi replay cho lượt đã lưu (hydrate thẻ tươi từ DB, không tái tạo cartPreview/action)
async function buildReplayResponse(existingTurn, conv, checkedAt) {
  const [hydrated] = await hydrateTurns([existingTurn], checkedAt);
  return {
    requestId: existingTurn.requestId,
    conversationId: String(conv._id),
    version: conv.version,
    turnCount: conv.turnCount,
    title: conv.title,
    expiresAt: conv.expiresAt instanceof Date ? conv.expiresAt.toISOString() : String(conv.expiresAt),
    filters: conv.filters || {},
    lastShownIds: Array.isArray(conv.lastShownIds) ? conv.lastShownIds : [],
    intent: hydrated.intent,
    reply: hydrated.reply,
    cards: hydrated.cards,
    comparison: hydrated.comparison,
    cartPreview: null,
    action: null,
    degraded: hydrated.degraded,
    replayed: true,
    checkedAt,
  };
}

// Xử lý một lượt tin nhắn trợ lý mua sắm (stateless cho khách, lưu MongoDB có transaction cho customer)
export async function processChatMessage(
  input,
  { user = null, chatConfig, chatAdapter = null, limiter = defaultLimiter, signal: externalSignal } = {},
) {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();

  // Nhánh 1: Khách vãng lai (không đăng nhập)
  if (!user) {
    if (input.conversationId !== undefined || input.version !== undefined) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Cần đăng nhập để sử dụng hội thoại đã lưu');
    }
    if (!chatConfig?.enabled) {
      throw new AppError(503, 'CHAT_UNAVAILABLE', 'Trợ lý mua sắm hiện đang tạm tắt');
    }
    assertNoSensitiveInput(input);

    const inference = await executeChatInference({
      input,
      user: null,
      prevFilters: input.guestContext?.filters || {},
      lastShownIds: input.guestContext?.lastShownIds || [],
      pageProductId: input.page?.productId || null,
      chatConfig,
      chatAdapter,
      limiter,
      externalSignal,
      checkedAt,
    });

    logChatMetadata({
      requestId: input.requestId,
      intent: inference.intent,
      durationMs: Date.now() - startedAt,
      errorCode: inference.errorCode,
      resultCount: inference.cards.length,
      model: chatConfig.model,
      degraded: inference.degraded,
    });

    return {
      requestId: input.requestId,
      intent: inference.intent,
      reply: inference.reply,
      cards: inference.cards,
      comparison: inference.comparison,
      cartPreview: inference.cartPreview,
      action: inference.action,
      degraded: inference.degraded,
      guestContext: {
        filters: inference.nextFilters,
        lastShownIds: inference.nextLastShownIds,
      },
      checkedAt,
    };
  }

  // Nhánh 2: Customer đã đăng nhập (bắt buộc dùng conversationId + version, cấm guestContext)
  if (input.guestContext !== undefined) {
    throw new AppError(400, 'VALIDATION', 'Tài khoản đã đăng nhập không được gửi guestContext');
  }
  if (input.conversationId === undefined || input.version === undefined) {
    throw new AppError(400, 'VALIDATION', 'Thiếu conversationId hoặc version cho cuộc trò chuyện đã lưu');
  }
  if (!chatConfig?.enabled) {
    throw new AppError(503, 'CHAT_UNAVAILABLE', 'Trợ lý mua sắm hiện đang tạm tắt');
  }

  // Quét PII trước khi băm inputHash và trước mọi thao tác DB/model
  assertNoSensitiveInput(input);

  const inputHash = computeInputHash({
    text: input.text,
    page: input.page,
    version: input.version,
  });

  const ownerObjId = toObjectId(user.id);
  const convObjId = toObjectId(input.conversationId);
  const readNow = new Date();

  // Xác minh hội thoại tồn tại, đúng chủ sở hữu và còn hạn
  const conv = await ChatConversation.findOne({
    _id: convObjId,
    ownerId: ownerObjId,
    expiresAt: { $gt: readNow },
  }).lean();

  if (!conv) {
    throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Không tìm thấy cuộc trò chuyện');
  }

  // Kiểm tra idempotency theo (conversationId, ownerId, requestId) trước khi kiểm tra version và turnCount
  const existingTurn = await ChatTurn.findOne({
    conversationId: convObjId,
    ownerId: ownerObjId,
    requestId: input.requestId,
  }).lean();

  if (existingTurn) {
    if (existingTurn.inputHash !== inputHash) {
      throw new AppError(409, 'REQUEST_CONFLICT', 'requestId đã được sử dụng cho một nội dung khác');
    }
    return buildReplayResponse(existingTurn, conv, checkedAt);
  }

  if (conv.turnCount >= MAX_TURNS_PER_CONVERSATION) {
    throw new AppError(409, 'TURN_LIMIT', 'Cuộc trò chuyện đã đạt giới hạn 100 lượt. Vui lòng tạo cuộc trò chuyện mới.');
  }
  if (conv.version !== input.version) {
    throw new AppError(409, 'VERSION_CONFLICT', 'Cuộc trò chuyện đã được cập nhật ở phiên khác. Vui lòng tải lại.');
  }

  // Thực thi suy luận ngoài transaction để không khóa DB khi gọi Ollama
  const inference = await executeChatInference({
    input,
    user,
    prevFilters: conv.filters || {},
    lastShownIds: Array.isArray(conv.lastShownIds) ? conv.lastShownIds : [],
    pageProductId: input.page?.productId || null,
    chatConfig,
    chatAdapter,
    limiter,
    externalSignal,
    checkedAt,
  });

  // Chuẩn bị bản ghi lưu trữ (không lưu dữ liệu đơn hàng cá nhân, giữ nguyên ký tự toán học như "< 15tr")
  const storedInput = sanitizeStoredInput(input.text);
  const productIds = inference.cards.map((c) => c.productId).slice(0, 3);
  const topPickCard = inference.cards.find((c) => c.isTopPick);
  const reasons = {};
  for (const card of inference.cards) {
    if (card.reason) reasons[card.productId] = card.reason;
  }
  const storedReplyMessage =
    inference.intent === 'my_orders'
      ? 'Mình đang mở danh sách đơn hàng gần đây của bạn.'
      : inference.reply;

  // Ghi cập nhật hội thoại và lượt mới trong cùng 1 transaction ngắn
  const session = await mongoose.startSession();
  let updatedConv = null;
  let duplicateKey = false;

  try {
    await session.withTransaction(async () => {
      const writeNow = new Date();
      const nextExpiresAt = computeExpiresAt(writeNow, chatConfig.retentionDays);
      const setPatch = {
        filters: inference.nextFilters,
        lastShownIds: inference.nextLastShownIds,
        expiresAt: nextExpiresAt,
      };
      if (conv.turnCount === 0) {
        setPatch.title = sanitizeTitle(storedInput);
      }

      updatedConv = await ChatConversation.findOneAndUpdate(
        {
          _id: convObjId,
          ownerId: ownerObjId,
          version: input.version,
          turnCount: { $lt: MAX_TURNS_PER_CONVERSATION },
          expiresAt: { $gt: writeNow },
        },
        {
          $inc: { version: 1, turnCount: 1 },
          $set: setPatch,
        },
        { returnDocument: 'after', session },
      ).lean();

      // Nếu hội thoại vừa bị xóa, hết hạn hoặc đổi version thì dừng ngay không tạo ChatTurn mồ côi
      if (!updatedConv) {
        return;
      }

      await ChatTurn.create(
        [
          {
            conversationId: convObjId,
            ownerId: ownerObjId,
            requestId: input.requestId,
            inputHash,
            input: storedInput,
            intent: inference.intent,
            productIds,
            topPickId: topPickCard ? topPickCard.productId : null,
            replyTemplate: {
              message: storedReplyMessage,
              reasons,
              comparisonNote: inference.comparison?.note || null,
            },
            degraded: inference.degraded,
            createdAt: writeNow,
          },
        ],
        { session },
      );
    });
  } catch (err) {
    if (err?.code === 11000) {
      duplicateKey = true;
      updatedConv = null;
    } else {
      throw err;
    }
  } finally {
    await session.endSession();
  }

  // Phân loại chính xác nguyên nhân khi không thể commit transaction (xóa, replay, conflict, turn limit)
  if (!updatedConv || duplicateKey) {
    const latestConv = await ChatConversation.findOne({
      _id: convObjId,
      ownerId: ownerObjId,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (!latestConv) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Cuộc trò chuyện không còn tồn tại hoặc đã hết hạn');
    }

    const racedTurn = await ChatTurn.findOne({
      conversationId: convObjId,
      ownerId: ownerObjId,
      requestId: input.requestId,
    }).lean();

    if (racedTurn) {
      if (racedTurn.inputHash !== inputHash) {
        throw new AppError(409, 'REQUEST_CONFLICT', 'requestId đã được sử dụng cho một nội dung khác');
      }
      return buildReplayResponse(racedTurn, latestConv, checkedAt);
    }

    if (latestConv.turnCount >= MAX_TURNS_PER_CONVERSATION) {
      throw new AppError(409, 'TURN_LIMIT', 'Cuộc trò chuyện đã đạt giới hạn 100 lượt. Vui lòng tạo cuộc trò chuyện mới.');
    }

    throw new AppError(409, 'VERSION_CONFLICT', 'Cuộc trò chuyện đã được cập nhật ở phiên khác. Vui lòng tải lại.');
  }

  logChatMetadata({
    requestId: input.requestId,
    intent: inference.intent,
    durationMs: Date.now() - startedAt,
    errorCode: inference.errorCode,
    resultCount: inference.cards.length,
    model: chatConfig.model,
    degraded: inference.degraded,
  });

  return {
    requestId: input.requestId,
    conversationId: String(updatedConv._id),
    version: updatedConv.version,
    turnCount: updatedConv.turnCount,
    title: updatedConv.title,
    expiresAt: updatedConv.expiresAt instanceof Date ? updatedConv.expiresAt.toISOString() : String(updatedConv.expiresAt),
    filters: updatedConv.filters || {},
    lastShownIds: Array.isArray(updatedConv.lastShownIds) ? updatedConv.lastShownIds : [],
    intent: inference.intent,
    reply: inference.reply,
    cards: inference.cards,
    comparison: inference.comparison,
    cartPreview: inference.cartPreview,
    action: inference.action,
    degraded: inference.degraded,
    checkedAt,
  };
}
