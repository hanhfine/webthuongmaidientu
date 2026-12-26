// Bộ kiểm tra Zod cho API trợ lý AI và đầu ra có cấu trúc của mô hình
import { z } from 'zod';

const OBJECT_ID_REGEX = /^[0-9a-f]{24}$/i;

export const ALLOWED_FILTER_KEYS = [
  'category',
  'subType',
  'brand',
  'excludedBrands',
  'minPrice',
  'maxPrice',
  'maxPriceExclusive',
  'inStockOnly',
  'minRamGb',
  'needs',
  'sortBy',
  'q',
];

const NEED_VALUES = ['performance', 'battery', 'display', 'storage', 'budget'];
const CATEGORY_VALUES = ['Điện thoại', 'Laptop', 'Phụ kiện'];
const SUBTYPE_VALUES = [
  'laptop',
  'tablet',
  'monitor',
  'headphone',
  'speaker',
  'mouse',
  'keyboard',
  'watch',
  'charger',
  'powerbank',
  'storage',
  'case',
  'hub',
  'stylus',
  'selfie_camera',
];
const SORT_VALUES = ['price_asc', 'price_desc', 'rating'];

// Kiểm tra bất biến khoảng giá hợp lệ cho bộ lọc
function validatePriceBounds(val, ctx) {
  const hasMin = typeof val.minPrice === 'number';
  const hasMax = typeof val.maxPrice === 'number';

  if (val.maxPriceExclusive === true && !hasMax) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxPriceExclusive'],
      message: 'maxPriceExclusive chỉ được bật khi có maxPrice',
    });
  }

  if (hasMin && hasMax) {
    if (val.minPrice > val.maxPrice) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['minPrice'],
        message: 'minPrice không được lớn hơn maxPrice',
      });
    }
    if (val.minPrice === val.maxPrice && val.maxPriceExclusive === true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxPrice'],
        message: 'Khoảng giá rỗng không hợp lệ',
      });
    }
  }
}

// Schema bộ lọc lưu trong guestContext phía client
export const chatFiltersSchema = z
  .object({
    category: z.enum(CATEGORY_VALUES).optional(),
    subType: z.enum(SUBTYPE_VALUES).optional(),
    brand: z.string().trim().min(1).max(60).optional(),
    excludedBrands: z.array(z.string().trim().min(1).max(60)).max(5).optional(),
    minPrice: z.number().int().min(0).max(500_000_000).optional(),
    maxPrice: z.number().int().min(0).max(500_000_000).optional(),
    maxPriceExclusive: z.boolean().optional(),
    inStockOnly: z.boolean().optional(),
    minRamGb: z.number().int().min(1).max(256).optional(),
    needs: z.array(z.enum(NEED_VALUES)).max(5).optional(),
    sortBy: z.enum(SORT_VALUES).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    awaitingChoiceNeed: z.boolean().optional(),
  })
  .strict()
  .superRefine(validatePriceBounds);

// Schema payload cho POST /api/chat/messages
export const chatMessageRequestSchema = z
  .object({
    requestId: z.string().uuid('requestId phải là UUID hợp lệ'),
    text: z.string().trim().min(1, 'Nội dung tin nhắn không được để trống').max(1000, 'Tin nhắn tối đa 1000 ký tự'),
    conversationId: z.string().regex(OBJECT_ID_REGEX, 'conversationId phải là ObjectId 24 ký tự hex').optional(),
    version: z.number().int().min(0).optional(),
    page: z
      .object({
        kind: z.enum(['home', 'catalog', 'product', 'cart', 'orders', 'other']).default('other'),
        productId: z.string().regex(OBJECT_ID_REGEX, 'productId không hợp lệ').optional(),
      })
      .strict()
      .optional(),
    guestContext: z
      .object({
        filters: chatFiltersSchema.optional(),
        lastShownIds: z.array(z.string().regex(OBJECT_ID_REGEX, 'ID sản phẩm không hợp lệ')).max(3).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasConversationRef = val.conversationId !== undefined || val.version !== undefined;
    if (hasConversationRef && val.guestContext !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guestContext'],
        message: 'Không được gửi đồng thời guestContext cùng conversationId hoặc version',
      });
    }
  });

// Schema cho trường set trong bước 1 extractIntent (chấp nhận null ở khóa hợp lệ, cấm khóa lạ)
const extractSetSchema = z
  .object({
    category: z.enum(CATEGORY_VALUES).nullable().optional(),
    subType: z.enum(SUBTYPE_VALUES).nullable().optional(),
    brand: z.string().trim().min(1).max(60).nullable().optional(),
    excludedBrands: z.array(z.string().trim().min(1).max(60)).max(5).nullable().optional(),
    minPrice: z.number().int().min(0).max(500_000_000).nullable().optional(),
    maxPrice: z.number().int().min(0).max(500_000_000).nullable().optional(),
    maxPriceExclusive: z.boolean().nullable().optional(),
    inStockOnly: z.boolean().nullable().optional(),
    minRamGb: z.number().int().min(1).max(256).nullable().optional(),
    needs: z.array(z.enum(NEED_VALUES)).max(5).nullable().optional(),
    sortBy: z.enum(SORT_VALUES).nullable().optional(),
    q: z.string().trim().min(1).max(100).nullable().optional(),
  })
  .strict()
  .superRefine(validatePriceBounds);

// Schema đầu ra bước 1 extractIntent của mô hình
export const extractIntentOutputSchema = z
  .object({
    intent: z.enum([
      'search',
      'recommend',
      'compare',
      'product_detail',
      'cart_preview',
      'my_orders',
      'policy',
      'reset',
      'greet',
      'unsupported',
      'chitchat',
    ]),
    set: extractSetSchema.optional().default({}),
    clear: z.array(z.enum(ALLOWED_FILTER_KEYS)).max(ALLOWED_FILTER_KEYS.length).optional().default([]),
    resetFilters: z.boolean().optional().default(false),
    positions: z.array(z.number().int().min(1).max(3)).max(3).optional().default([]),
    quantity: z.number().int().min(1).max(20).nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const clearSet = new Set(val.clear || []);
    for (const [key, value] of Object.entries(val.set || {})) {
      if (value !== null && value !== undefined && clearSet.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['set', key],
          message: `Khóa "${key}" không được vừa nằm trong set vừa nằm trong clear`,
        });
      }
    }
  });

// Schema đầu ra bước 2 rankAndExplain của mô hình
export const rankAndExplainOutputSchema = z
  .object({
    topPickId: z.string().regex(OBJECT_ID_REGEX, 'topPickId không hợp lệ'),
    orderedIds: z.array(z.string().regex(OBJECT_ID_REGEX, 'orderedIds không hợp lệ')).min(1).max(3),
    summary: z.string().trim().min(1).max(600),
    reasons: z.record(z.string(), z.string().trim().min(1).max(260)),
    comparisonNote: z.string().trim().max(400).nullable().optional(),
  })
  .strict();

const BASE64URL_REGEX = /^[A-Za-z0-9_-]{1,256}$/;

// Mã hóa cursor phân trang gồm mốc thời gian ISO và ObjectId sang base64url
export function encodeChatCursor(dateValue, idValue) {
  const iso = dateValue instanceof Date ? dateValue.toISOString() : new Date(dateValue).toISOString();
  const payload = JSON.stringify({ t: iso, id: String(idValue) });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

// Giải mã và kiểm tra nghiêm ngặt cursor base64url (chỉ nhận đúng 2 khóa { t, id })
export function decodeChatCursor(raw) {
  if (typeof raw !== 'string' || !BASE64URL_REGEX.test(raw)) {
    return null;
  }
  let parsed;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const keys = Object.keys(parsed);
  if (keys.length !== 2 || !keys.includes('t') || !keys.includes('id')) {
    return null;
  }
  if (typeof parsed.t !== 'string' || typeof parsed.id !== 'string') {
    return null;
  }
  if (!OBJECT_ID_REGEX.test(parsed.id)) {
    return null;
  }
  const dateObj = new Date(parsed.t);
  if (Number.isNaN(dateObj.getTime()) || dateObj.toISOString() !== parsed.t) {
    return null;
  }
  return { t: dateObj, id: parsed.id };
}

// Kiểm tra nghiêm ngặt tham số query limit (số nguyên 1..50, không coerce âm thầm)
const strictLimitSchema = z
  .union([z.string(), z.number()])
  .optional()
  .transform((val, ctx) => {
    if (val === undefined) return 20;
    if (typeof val === 'number') {
      if (!Number.isInteger(val) || val < 1 || val > 50) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'limit phải là số nguyên từ 1 đến 50' });
        return z.NEVER;
      }
      return val;
    }
    if (!/^\d+$/.test(val)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'limit phải là số nguyên từ 1 đến 50' });
      return z.NEVER;
    }
    const num = Number(val);
    if (!Number.isInteger(num) || num < 1 || num > 50) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'limit phải là số nguyên từ 1 đến 50' });
      return z.NEVER;
    }
    return num;
  });

// Kiểm tra nghiêm ngặt tham số cursor/before dạng base64url
const strictCursorSchema = z
  .string()
  .optional()
  .transform((val, ctx) => {
    if (val === undefined) return null;
    const decoded = decodeChatCursor(val);
    if (!decoded) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Cursor phân trang không hợp lệ' });
      return z.NEVER;
    }
    return decoded;
  });

// Schema query cho GET /api/chat/conversations
export const listConversationsQuerySchema = z
  .object({
    cursor: strictCursorSchema,
    limit: strictLimitSchema,
  })
  .strict();

// Schema query cho GET /api/chat/conversations/:id
export const getConversationQuerySchema = z
  .object({
    before: strictCursorSchema,
    limit: strictLimitSchema,
  })
  .strict();
