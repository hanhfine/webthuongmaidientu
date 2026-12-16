import { z } from 'zod';
import { sanitizeText } from '../lib/sanitize.js';

export const categorySchema = z.object({
  // Kiểm tra nội dung còn lại sau khi loại thẻ HTML.
  name: z.string().transform(sanitizeText).pipe(z.string().min(1, 'Tên danh mục bắt buộc')),
  isActive: z.boolean().optional(),
});
