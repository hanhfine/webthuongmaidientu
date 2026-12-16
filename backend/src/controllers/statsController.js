import * as service from '../services/statsService.js';
import { revenueQuerySchema } from '../validators/stats.js';

// Trả thống kê toàn thời gian.
export async function overview(req, res) {
  res.json(await service.overview());
}

export const revenue = async (req, res) =>
  res.json(await service.revenue(revenueQuerySchema.parse(req.query)));
