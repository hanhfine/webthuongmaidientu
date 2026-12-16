import { z } from 'zod';
import { isSafeUrl, sanitizeText } from '../lib/sanitize.js';

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'ID không hợp lệ');

// Dùng cùng quy tắc URL cho ảnh chính và bộ ảnh.
const imageUrl = z.string().trim().refine(isSafeUrl, 'URL ảnh không hợp lệ');

export const productSchema = z.object({
  // Kiểm tra nội dung còn lại sau khi loại thẻ HTML.
  name: z.string().transform(sanitizeText).pipe(z.string().min(1, 'Tên sản phẩm bắt buộc')),
  categoryId: objectId,
  // Kiểm tra nội dung còn lại sau khi loại thẻ HTML.
  brand: z.string().transform(sanitizeText).pipe(z.string().min(1, 'Hãng bắt buộc')),
  price: z.number().int().min(0),
  stock: z.number().int().min(0),
  description: z.string().transform(sanitizeText).default(''),
  specs: z.record(z.string()).default({}),
  imageId: objectId.nullable().optional(),
  image: imageUrl.nullable().optional(),
  images: z.array(imageUrl).optional(),
  isActive: z.boolean().optional(),
});

export const productPatchSchema = productSchema.partial();

const optionalPrice = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? undefined : v),
  z.coerce.number().min(0).optional(),
);

export const searchSchema = z.object({
  q: z.string().trim().optional(),
  category: z.string().optional(),
  brand: z.string().trim().optional(),
  minPrice: optionalPrice,
  maxPrice: optionalPrice,
  sort: z.preprocess((val) => {
    if (val === '-ratingAvg' || val === '-rating' || val === 'ratingAvg') return 'rating';
    if (val === '-price') return 'price_desc';
    if (val === 'price' || val === '+price') return 'price_asc';
    if (val === '-createdAt' || val === 'new') return 'newest';
    return val;
  }, z.enum(['newest', 'price_asc', 'price_desc', 'rating']).default('newest')),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});

// Mở rộng bộ lọc chỉ dành cho quản trị viên.
export const adminSearchSchema = searchSchema.extend({
  status: z.enum(['active', 'inactive']).optional(),
  stockStatus: z.enum(['in', 'low', 'out']).optional(),
});
