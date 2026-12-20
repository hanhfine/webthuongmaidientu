import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
// Dùng chung ứng dụng Express với các helper kiểm thử đơn hàng.
import { app, setup, resetDb, teardown, loginAs, createProduct, createPromotion, placeOrder } from './helpers.js';
import { Product } from '../src/models/Product.js';
import { Promotion } from '../src/models/Promotion.js';

before(setup);
beforeEach(resetDb);
after(teardown);

test('[OWASP A01 - Chống IDOR] Khách chỉ thấy đơn hàng của mình và không thể đọc đơn của khách khác (404)', async () => {
  const a = await loginAs();
  const b = await loginAs();
  const p = await createProduct();
  const orderA = await placeOrder(a.user, [[p, 1]]);
  await placeOrder(b.user, [[p, 1]]);
  const list = await a.agent.get('/api/orders');
  assert.equal(list.body.total, 1);
  assert.equal((await a.agent.get(`/api/orders/${orderA._id}`)).status, 200);
  assert.equal((await b.agent.get(`/api/orders/${orderA._id}`)).status, 404);
});

test('[OWASP A04 - Toàn vẹn nghiệp vụ] Hủy đơn hoàn tồn kho và mã giảm giá đúng 1 lần, chống hủy trùng (409)', async () => {
  const { agent, user } = await loginAs();
  const p = await createProduct({ stock: 5 });
  await createPromotion({ code: 'SALE10' });
  const order = await placeOrder(user, [[p, 2]], { promotionCode: 'SALE10' });
  assert.equal((await Product.findById(p._id)).stock, 3);
  const first = await agent.post(`/api/orders/${order._id}/cancel`);
  assert.equal(first.status, 200);
  assert.equal(first.body.status, 'cancelled');
  assert.equal((await Product.findById(p._id)).stock, 5);
  assert.equal((await Promotion.findOne({ code: 'SALE10' })).usedCount, 0);
  const second = await agent.post(`/api/orders/${order._id}/cancel`);
  assert.equal(second.status, 409);
  assert.equal((await Product.findById(p._id)).stock, 5);
});

test('[OWASP A01/A04 - Chống IDOR & Nghiệp vụ] Khách khác không hủy được đơn của mình; đơn đã thanh toán không được hủy', async () => {
  const a = await loginAs();
  const b = await loginAs();
  const admin = await loginAs({ role: 'admin' });
  const p = await createProduct();
  const order = await placeOrder(a.user, [[p, 1]]);
  assert.equal((await b.agent.post(`/api/orders/${order._id}/cancel`)).status, 404);
  await admin.agent.patch(`/api/admin/orders/${order._id}/payment`).send({ paymentStatus: 'paid' }).expect(200);
  const res = await a.agent.post(`/api/orders/${order._id}/cancel`);
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'CANNOT_CANCEL');
});

test('[OWASP A04 - State Machine] Admin chuyển trạng thái đơn đúng luồng (confirmed → shipping → delivered)', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await loginAs();
  const p = await createProduct();
  const order = await placeOrder(user, [[p, 1]]);
  const url = `/api/admin/orders/${order._id}/status`;
  for (const status of ['confirmed', 'shipping', 'delivered']) {
    const res = await admin.agent.patch(url).send({ status });
    assert.equal(res.status, 200, status);
    assert.equal(res.body.status, status);
  }
  const final = await admin.agent.get(`/api/admin/orders?status=delivered`);
  assert.ok(final.body.items[0].deliveredAt);
});

test('[OWASP A04 - State Machine] Từ chối chuyển trạng thái đơn nhảy cóc không hợp lệ (409)', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await loginAs();
  const order = await placeOrder(user, [[await createProduct(), 1]]);
  const res = await admin.agent.patch(`/api/admin/orders/${order._id}/status`).send({ status: 'delivered' });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'INVALID_TRANSITION');
});

test('[OWASP A04 - Nghiệp vụ thanh toán] Đơn chuyển khoản không thể xác nhận trước khi ghi nhận thanh toán (409)', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await loginAs();
  const order = await placeOrder(user, [[await createProduct(), 1]], { paymentMethod: 'bank' });
  const url = `/api/admin/orders/${order._id}/status`;
  const early = await admin.agent.patch(url).send({ status: 'confirmed' });
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'PAYMENT_REQUIRED');
  await admin.agent.patch(`/api/admin/orders/${order._id}/payment`).send({ paymentStatus: 'paid' }).expect(200);
  assert.equal((await admin.agent.patch(url).send({ status: 'confirmed' })).status, 200);
});

test('[OWASP A01 - Phân quyền Admin] Admin hủy được đơn chưa thanh toán (hoàn kho); khách gọi API admin bị chặn 403', async () => {
  const admin = await loginAs({ role: 'admin' });
  const customer = await loginAs();
  const p = await createProduct({ stock: 4 });
  const order = await placeOrder(customer.user, [[p, 2]]);
  const res = await admin.agent.patch(`/api/admin/orders/${order._id}/status`).send({ status: 'cancelled' });
  assert.equal(res.body.status, 'cancelled');
  assert.equal((await Product.findById(p._id)).stock, 4);
  assert.equal((await customer.agent.get('/api/admin/orders')).status, 403);
});

test('[OWASP A04 - Toàn vẹn thanh toán] Chỉ được xác nhận thanh toán 1 lần và không xác nhận trên đơn đã hủy (409)', async () => {
  const admin = await loginAs({ role: 'admin' });
  const { user } = await loginAs();
  const order = await placeOrder(user, [[await createProduct(), 1]]);
  const url = `/api/admin/orders/${order._id}/payment`;
  assert.equal((await admin.agent.patch(url).send({ paymentStatus: 'paid' })).status, 200);
  assert.equal((await admin.agent.patch(url).send({ paymentStatus: 'paid' })).status, 409);
  const other = await placeOrder(user, [[await createProduct(), 1]]);
  await admin.agent.patch(`/api/admin/orders/${other._id}/status`).send({ status: 'cancelled' });
  assert.equal((await admin.agent.patch(`/api/admin/orders/${other._id}/payment`).send({ paymentStatus: 'paid' })).status, 409);
});

// Kiểm thử quyền truy cập endpoint xem trạng thái thanh toán đơn hàng
test('[OWASP A01 - Chống IDOR] API payment-status chặn chưa đăng nhập (401), chặn khách khác (403), cho phép chủ đơn (200)', async () => {
  const { agent: clientA, user: userA } = await loginAs();
  const { agent: clientB } = await loginAs();

  const product = await createProduct();
  const orderA = await placeOrder(userA, [[product, 1]], { paymentMethod: 'bank' });

  // Khách chưa đăng nhập bị chặn 401
  const resUnauth = await request(app).get(`/api/orders/${orderA._id}/payment-status`);
  assert.equal(resUnauth.status, 401);

  // Khách khác xem đơn của khách A bị chặn 403
  const resForbidden = await clientB.get(`/api/orders/${orderA._id}/payment-status`);
  assert.equal(resForbidden.status, 403);

  // Chủ đơn xem trạng thái thanh toán thành công
  const resSuccess = await clientA.get(`/api/orders/${orderA._id}/payment-status`);
  assert.equal(resSuccess.status, 200);
  assert.equal(resSuccess.body.paymentStatus, 'pending');
});

// Kiểm thử bộ lọc trạng thái đơn hàng ở endpoint /api/orders của khách hàng
test('Khách lọc danh sách đơn theo query status chính xác (pending, cancelled, tất cả)', async () => {
  const { agent, user } = await loginAs();
  const product = await createProduct({ stock: 10 });
  const pendingOrder = await placeOrder(user, [[product, 1]]);
  const cancelledOrder = await placeOrder(user, [[product, 1]]);

  await agent.post(`/api/orders/${cancelledOrder._id}/cancel`).expect(200);

  const onlyPending = await agent.get('/api/orders?status=pending').expect(200);
  assert.equal(onlyPending.body.total, 1);
  assert.equal(onlyPending.body.items[0]._id, String(pendingOrder._id));
  assert.equal(onlyPending.body.items[0].status, 'pending');

  const onlyCancelled = await agent.get('/api/orders?status=cancelled').expect(200);
  assert.equal(onlyCancelled.body.total, 1);
  assert.equal(onlyCancelled.body.items[0]._id, String(cancelledOrder._id));
  assert.equal(onlyCancelled.body.items[0].status, 'cancelled');

  const allOrders = await agent.get('/api/orders').expect(200);
  assert.equal(allOrders.body.total, 2);
});
