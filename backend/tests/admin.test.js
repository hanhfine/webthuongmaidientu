import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, setup, resetDb, teardown, loginAs, createUser, createProduct, placeOrder } from './helpers.js';
import { Order } from '../src/models/Order.js';
import { Product } from '../src/models/Product.js';

before(setup);
beforeEach(resetDb);
after(teardown);

// Kiểm tra quyền và số liệu khi chưa có sản phẩm hoặc đơn.
test('Chỉ admin được xem tổng quan, nhóm trống trả số không', async () => {
  const { agent } = await loginAs({ role: 'admin' });
  const customer = await loginAs();
  const path = '/api/admin/stats/overview';
  for (const endpoint of [path, '/api/admin/products', '/api/admin/orders']) {
    await request(app).get(endpoint).expect(401);
    await customer.agent.get(endpoint).expect(403);
  }
  const result = await agent.get(path).expect(200);
  assert.deepEqual(result.body, {
    products: { active: 0, availableStock: 0, lowStock: 0, outOfStock: 0 },
    users: { total: 2 },
    orders: { pending: 0, confirmed: 0, shipping: 0, delivered: 0, cancelled: 0 },
    topProducts: [],
  });
});

// Đối chiếu số liệu toàn kho và xếp hạng theo đơn đã giao, đã trả tiền.
test('Tổng quan tính toàn bộ kho active và nhóm sản phẩm theo mã dù đổi tên', async () => {
  const { agent } = await loginAs({ role: 'admin' });
  const { user } = await createUser({ isActive: false });
  const hidden = await createProduct({ stock: 1, isActive: false });
  const rows = Array.from({ length: 51 }, (_, index) => ({
    categoryId: hidden.categoryId, name: 'Máy ' + index, slug: 'may-' + index,
    price: 100, brand: 'A', stock: index, reservedStock: 1,
  }));
  const products = await Product.insertMany(rows);

  // Tạo đơn có nhiều sản phẩm đồng hạng và một sản phẩm đổi tên.
  const items = products.slice(0, 6).map(p => ({
    productId: p._id, name: p.name, quantity: 2, price: 100,
  }));
  const paid = { total: 50000, status: 'delivered', paymentStatus: 'paid' };
  const first = await makeOrder(user, paid);
  await Order.updateOne({ _id: first._id }, { items });
  const second = await makeOrder(user, paid);
  await Order.updateOne({ _id: second._id }, { items: [{ ...items[5], name: 'Tên mới', quantity: 1 }] });
  for (const changes of [{ status: 'shipping' }, { paymentStatus: 'unpaid' }]) {
    const ignored = await makeOrder(user, { ...paid, ...changes });
    await Order.updateOne({ _id: ignored._id }, { items: [{ ...items[0], quantity: 100 }] });
  }

  // Mô phỏng đơn cũ có trạng thái ngoài danh sách.
  await Order.collection.insertOne({ status: 'legacy' });

  // Đối chiếu biên tồn kho và thứ tự sản phẩm.
  const { body } = await agent.get('/api/admin/stats/overview').expect(200);
  assert.deepEqual(body.products, { active: 51, availableStock: 1275, lowStock: 5, outOfStock: 1 });
  const low = await agent.get('/api/admin/products?status=active&stockStatus=low').expect(200);
  assert.equal(body.products.lowStock, low.body.total);
  assert.equal(body.users.total, 2);
  assert.deepEqual(body.orders, { pending: 0, confirmed: 0, shipping: 1, delivered: 3, cancelled: 0 });
  assert.deepEqual(body.topProducts[0], { productId: String(items[5].productId), name: 'Tên mới', quantitySold: 3 });
  assert.deepEqual(body.topProducts.slice(1).map(p => p.productId), items.slice(0, 4).map(p => String(p.productId)));
});

// Kiểm tra các biên tồn kho và quyền xem sản phẩm ẩn.
test('Admin lọc tồn kho trước phân trang, khách chỉ thấy sản phẩm đang bán', async () => {
  const { agent } = await loginAs({ role: 'admin' });
  const path = '/api/admin/products';
  for (const stock of [0, 1, 5, 6]) {
    await createProduct({ stock, reservedStock: 2 });
  }
  const hidden = await createProduct({ isActive: false, stock: 5 });
  const low = await agent.get(path).query({ status: 'active', stockStatus: 'low', q: 'apple', pageSize: 1, page: 2 }).expect(200);
  assert.equal(low.body.total, 2);
  assert.equal(low.body.items.length, 1);
  const inactive = await agent.get(path).query({ status: 'inactive', stockStatus: 'low' }).expect(200);
  assert.deepEqual(inactive.body.items.map(item => item._id), [String(hidden._id)]);
  for (const [stockStatus, stock] of [['in', 6], ['out', 0]]) {
    const result = await agent.get(path).query({ stockStatus }).expect(200);
    assert.deepEqual(result.body.items.map(item => item.stock), [stock]);
  }
  await agent.get(path).query({ status: 'bad' }).expect(400);
  await agent.get(path).query({ stockStatus: 'bad' }).expect(400);
  const visible = await request(app).get('/api/products?status=inactive').expect(200);
  assert.equal(visible.body.total, 4);
  assert.ok(visible.body.items.every(item => item.isActive));
});

// Kiểm tra lọc toàn bộ đơn trước khi giới hạn số dòng trả về.
test('Admin tìm mã đơn, tên và điện thoại theo chuỗi con kết hợp trạng thái', async () => {
  const { agent } = await loginAs({ role: 'admin' });
  const { user } = await createUser();
  const path = '/api/admin/orders';
  const order = await makeOrder(user, { total: 50000, status: 'pending', paymentStatus: 'unpaid' });
  await Order.updateOne({ _id: order._id }, {
    orderCode: 'DH.123+',
    'shippingAddress.fullName': 'Nguyễn Hà',
    'shippingAddress.phone': '0901234567',
  });
  await makeOrder(user, { total: 60000, status: 'confirmed', paymentStatus: 'paid' });

  // Bản ghi cũ hơn vẫn tìm thấy dù chỉ lấy một dòng.
  for (const q of [' dh.123+ ', 'UYỄN H', '0901']) {
    const result = await agent.get(path).query({ q, pageSize: 1 }).expect(200);
    assert.equal(result.body.total, 1);
    assert.equal(result.body.items[0]._id, String(order._id));
  }
  // Đối chiếu cả hai trường hợp khi kết hợp từ khóa với trạng thái.
  const matched = await agent.get(path).query({ q: '0901', status: 'pending' }).expect(200);
  assert.equal(matched.body.total, 1);
  assert.equal(matched.body.items[0]._id, String(order._id));
  const filtered = await agent.get(path).query({ q: '0901', status: 'confirmed' }).expect(200);
  assert.equal(filtered.body.total, 0);
  assert.deepEqual(filtered.body.items, []);
  assert.equal((await agent.get(path).query({ q: '.*' })).body.total, 0);
  assert.equal((await agent.get(path).query({ q: '  ', pageSize: 1 })).body.total, 2);
  await agent.get(path).query({ q: 'a'.repeat(101) }).expect(400);
});

test('[OWASP A01/A02 - Phân quyền & Bảo mật dữ liệu] Admin xem và tìm danh sách user nhưng không lộ passwordHash', async () => {
  const admin = await loginAs({ role: 'admin' });
  await createUser({ email: 'findme@test.local', fullName: 'Tìm Tôi' });
  const res = await admin.agent.get('/api/admin/users?q=findme');
  assert.equal(res.status, 200);
  assert.equal(res.body.total, 1);
  assert.equal(res.body.items[0].passwordHash, undefined);
});

test('[OWASP A01 - Phân quyền] Admin khóa tài khoản khách hàng (không đăng nhập được nữa) và không thể tự khóa mình', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user, email, password } = await createUser();
  const locked = await admin.agent.patch(`/api/admin/users/${user._id}/status`).send({ isActive: false });
  assert.equal(locked.status, 200);
  const login = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(login.status, 403);
  const self = await admin.agent.patch(`/api/admin/users/${admin.user._id}/status`).send({ isActive: false });
  assert.equal(self.status, 400);
});

test('[OWASP A01 - Broken Access Control] Khách hàng bị chặn 403 khi gọi API admin (/users, /stats/revenue)', async () => {
  const { agent } = await loginAs();
  assert.equal((await agent.get('/api/admin/users')).status, 403);
  assert.equal((await agent.get('/api/admin/stats/revenue')).status, 403);
});

async function makeOrder(user, { total, shippingFee = 30_000, status, paymentStatus, deliveredAt }) {
  return Order.create({
    userId: user._id,
    requestKey: `k-${Math.random()}`,
    items: [{ productId: user._id, name: 'x', price: total - shippingFee, quantity: 1 }],
    shippingAddress: { fullName: 'a', phone: '12345678', address: 'abcdef' },
    subtotal: total - shippingFee, shippingFee, total,
    paymentMethod: 'cod', paymentStatus, status, deliveredAt,
  });
}

test('[OWASP A04 - Nghiệp vụ thống kê] Doanh thu chỉ tính đơn đã giao (delivered) và đã thanh toán (paid), trừ phí ship', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await createUser();
  const day = new Date('2026-10-10T05:00:00Z');
  await makeOrder(user, { total: 1_030_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: day });
  await makeOrder(user, { total: 530_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: day });
  await makeOrder(user, { total: 999_000, status: 'delivered', paymentStatus: 'unpaid', deliveredAt: day });
  await makeOrder(user, { total: 999_000, status: 'cancelled', paymentStatus: 'paid', deliveredAt: day });
  await makeOrder(user, { total: 999_000, status: 'shipping', paymentStatus: 'paid', deliveredAt: day });
  await makeOrder(user, { total: 700_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: new Date('2026-09-01T05:00:00Z') });

  const res = await admin.agent.get('/api/admin/stats/revenue?from=2026-10-01&to=2026-10-31');
  assert.equal(res.status, 200);
  assert.equal(res.body.revenue, 1_000_000 + 500_000);
  assert.equal(res.body.orderCount, 2);
  assert.deepEqual(res.body.byDay, [{ date: '2026-10-10', revenue: 1_500_000, orders: 2 }]);
});

test('[OWASP A04 - Nghiệp vụ thống kê] Tham số ngày "to" bao gồm trọn cả ngày đó', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await createUser();
  await makeOrder(user, { total: 130_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: new Date('2026-10-31T12:00:00Z') });
  const res = await admin.agent.get('/api/admin/stats/revenue?from=2026-10-31&to=2026-10-31');
  assert.equal(res.body.orderCount, 1);
});

test('[OWASP A04 - Nghiệp vụ thống kê] Mốc ngày thống kê tính đúng theo múi giờ Việt Nam (+07:00)', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await createUser();
  await makeOrder(user, { total: 130_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: new Date('2026-10-31T23:59:59.999+07:00') });
  await makeOrder(user, { total: 130_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: new Date('2026-11-01T00:00:00+07:00') });
  const res = await admin.agent.get('/api/admin/stats/revenue?from=2026-10-01&to=2026-10-31');
  assert.equal(res.status, 200);
  assert.equal(res.body.orderCount, 1);
  assert.deepEqual(res.body.byDay, [{ date: '2026-10-31', revenue: 100_000, orders: 1 }]);
});

test('[OWASP A04 - Nghiệp vụ thống kê] Đơn giao 18:00Z ngày 30/09 (01:00 VN ngày 01/10) được tính vào ngày 01/10', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await createUser();
  await makeOrder(user, { total: 130_000, status: 'delivered', paymentStatus: 'paid', deliveredAt: new Date('2026-09-30T18:00:00Z') });
  const res = await admin.agent.get('/api/admin/stats/revenue?from=2026-10-01&to=2026-10-31');
  assert.equal(res.body.orderCount, 1);
  assert.deepEqual(res.body.byDay, [{ date: '2026-10-01', revenue: 100_000, orders: 1 }]);
});

test('[OWASP A03/A04 - Validate đầu vào] Từ chối ngày thống kê không hợp lệ với mã 400', async () => {
  const admin = await loginAs({ role: 'admin' });
  assert.equal((await admin.agent.get('/api/admin/stats/revenue?from=not-a-date')).status, 400);
  assert.equal((await admin.agent.get('/api/admin/stats/revenue?from=2026-02-31&to=2026-03-01')).status, 400);
});

test('[OWASP A03/A04 - Validate đầu vào] Từ chối khoảng ngày from > to với mã 400', async () => {
  const admin = await loginAs({ role: 'admin' });
  const res = await admin.agent.get('/api/admin/stats/revenue?from=2026-10-31&to=2026-10-01');
  assert.equal(res.status, 400);
});

test('[OWASP A01 - Chống bypass] Kiểm tra chống admin tự khóa mình không bị lách bằng ObjectId viết hoa', async () => {
  const admin = await loginAs({ role: 'admin' });
  const res = await admin.agent.patch(`/api/admin/users/${String(admin.user._id).toUpperCase()}/status`).send({ isActive: false });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'CANNOT_LOCK_SELF');
  assert.equal(res.body.message, 'Không thể thay đổi trạng thái của chính bạn');
});

test('[OWASP A01 - Phân quyền Admin] Admin xem chi tiết đơn hàng thành công, khách hàng gọi route admin bị chặn 403', async () => {
  const admin = await loginAs({ role: 'admin' });
  const customer = await loginAs({ email: 'dto@test.local' });
  const usersRes = await admin.agent.get('/api/admin/users?q=dto@test.local');
  assert.equal(usersRes.status, 200);
  assert.equal(usersRes.body.items[0].id, String(customer.user._id));
  assert.ok(usersRes.body.items[0].createdAt);

  const p = await createProduct({ price: 500_000 });
  const order = await placeOrder(customer.user, [[p, 1]], { paymentMethod: 'bank' });
  const adminOrderRes = await admin.agent.get(`/api/admin/orders/${order._id}`);
  assert.equal(adminOrderRes.status, 200);
  assert.equal(adminOrderRes.body.paymentInfo.method, 'bank');
  assert.equal((await customer.agent.get(`/api/admin/orders/${order._id}`)).status, 403);

  const cfgRes = await request(app).get('/api/config');
  assert.equal(cfgRes.status, 200);
  assert.equal(typeof cfgRes.body.shippingFee, 'number');
  assert.ok(cfgRes.body.bank.name && cfgRes.body.bank.account);
  assert.equal(typeof cfgRes.body.googleOAuthEnabled, 'boolean');
});

test('[OWASP A01 - Admin Reset 2FA] Admin đặt lại 2FA cho khách hàng, bị chặn tự đặt lại mình và khách bị chặn 403', async () => {
  const { generateTotpCode } = await import('../src/lib/totp.js');
  const admin = await loginAs({ role: 'admin' });
  const customer = await loginAs({ email: 'reset2fa@test.local', password: 'password123' });

  // Khách hàng không được gọi API reset 2FA
  await customer.agent.post(`/api/admin/users/${customer.user._id}/reset-2fa`).expect(403);

  // Tài khoản chưa bật 2FA trả 400 TWO_FACTOR_NOT_ENABLED
  const notEnabled = await admin.agent.post(`/api/admin/users/${customer.user._id}/reset-2fa`).expect(400);
  assert.equal(notEnabled.body.code, 'TWO_FACTOR_NOT_ENABLED');

  // Khách bật 2FA xong và kiểm tra đăng nhập yêu cầu 2FA
  const setup = await customer.agent.post('/api/auth/2fa/setup').expect(200);
  await customer.agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(setup.body.secret) }).expect(200);
  const step1 = await request(app).post('/api/auth/login').send({ email: 'reset2fa@test.local', password: 'password123' }).expect(200);
  assert.equal(step1.body.requiresTwoFactor, true);

  // Admin không thể tự đặt lại 2FA của chính mình
  const selfReset = await admin.agent.post(`/api/admin/users/${admin.user._id}/reset-2fa`).expect(400);
  assert.equal(selfReset.body.code, 'CANNOT_RESET_OWN_2FA');

  // Admin đặt lại 2FA cho khách hàng thành công và hủy luôn phiên tạm 2FA cũ
  const resetRes = await admin.agent.post(`/api/admin/users/${customer.user._id}/reset-2fa`).expect(200);
  assert.equal(resetRes.body.twoFactorEnabled, false);
  assert.equal(resetRes.body.recoveryCodesRemaining, 0);

  // Đăng nhập lại bình thường 1 bước và token 2FA cũ không còn hợp lệ
  await request(app).post('/api/auth/2fa/verify-login').send({ tempToken: step1.body.tempToken, code: '123456' }).expect(401);
  const normalLogin = await request(app).post('/api/auth/login').send({ email: 'reset2fa@test.local', password: 'password123' }).expect(200);
  assert.equal(normalLogin.body.requiresTwoFactor, undefined);
});
