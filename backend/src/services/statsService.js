import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { User } from '../models/User.js';
import { LOW_STOCK_THRESHOLD } from '../lib/stock.js';

// Tổng hợp tồn kho khả dụng của sản phẩm đang bán.
async function summarizeStock() {
  const [summary] = await Product.aggregate([
    { $match: { isActive: true } },
    { $facet: {
      totals: [{ $group: { _id: null, active: { $sum: 1 }, availableStock: { $sum: '$stock' } } }],
      low: [{ $match: { stock: { $gte: 1, $lte: LOW_STOCK_THRESHOLD } } }, { $count: 'count' }],
      out: [{ $match: { stock: 0 } }, { $count: 'count' }],
    } },
  ]);
  return {
    active: summary.totals[0]?.active ?? 0,
    availableStock: summary.totals[0]?.availableStock ?? 0,
    lowStock: summary.low[0]?.count ?? 0,
    outOfStock: summary.out[0]?.count ?? 0,
  };
}

// Xếp hạng theo số lượng đã bán và lấy tên tại đơn mới nhất.
function bestSellers() {
  return Order.aggregate([
    { $match: { status: 'delivered', paymentStatus: 'paid' } },
    { $unwind: '$items' },
    { $group: {
      _id: '$items.productId',
      name: { $top: { sortBy: { createdAt: -1, _id: -1 }, output: '$items.name' } },
      quantitySold: { $sum: '$items.quantity' },
    } },
    { $sort: { quantitySold: -1, _id: 1 } },
    { $limit: 5 },
    { $project: { _id: 0, productId: '$_id', name: 1, quantitySold: 1 } },
  ]);
}

// Chạy song song các truy vấn thống kê độc lập.
export async function overview() {
  const [products, total, counts, topProducts] = await Promise.all([
    summarizeStock(),
    User.countDocuments(),
    Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    bestSellers(),
  ]);

  // Bổ sung số không cho trạng thái chưa phát sinh đơn.
  const orders = { pending: 0, confirmed: 0, shipping: 0, delivered: 0, cancelled: 0 };
  for (const row of counts) {
    // Bỏ qua trạng thái lạ trong dữ liệu cũ.
    if (typeof row._id === 'string' && Object.hasOwn(orders, row._id)) {
      orders[row._id] = row.count;
    }
  }
  return { products, users: { total }, orders, topProducts };
}

export async function revenue({ from, to }) {
  const byDay = await Order.aggregate([
    { $match: { status: 'delivered', paymentStatus: 'paid', deliveredAt: { $gte: from, $lte: to } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$deliveredAt', timezone: 'Asia/Ho_Chi_Minh' } },
        revenue: { $sum: { $subtract: ['$total', '$shippingFee'] } },
        orders: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
    { $project: { _id: 0, date: '$_id', revenue: 1, orders: 1 } },
  ]);
  return {
    revenue: byDay.reduce((s, d) => s + d.revenue, 0),
    orderCount: byDay.reduce((s, d) => s + d.orders, 0),
    byDay,
  };
}
