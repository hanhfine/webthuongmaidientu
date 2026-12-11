import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, setup, resetDb, teardown, loginAs, createUser, createProduct, placeOrder } from './helpers.js';
import { Order } from '../src/models/Order.js';

before(setup);
beforeEach(resetDb);
after(teardown);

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
});
