import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, setup, resetDb, teardown, loginAs, createProduct, placeOrder } from './helpers.js';
import { createApp } from '../src/app.js';
import { Order } from '../src/models/Order.js';
import { createRateLimiter, isValidLuhn, containsValidCreditCard } from '../src/middleware/wafDefense.js';

before(setup);
beforeEach(resetDb);
after(teardown);

test('[OWASP A04 - WAF Honeypot] Chặn bot tự động điền field ẩn (website_url, hp_company) với mã 403', async () => {
  const regBot = await request(app).post('/api/auth/register').send({
    email: 'bot@spam.local',
    password: 'password123',
    fullName: 'Bot User',
    website_url: 'https://spam-bot.example',
  });
  assert.equal(regBot.status, 403);
  assert.equal(regBot.body.code, 'BOT_DETECTED');

  const loginBot = await request(app).post('/api/auth/login').send({
    email: 'bot@spam.local',
    password: 'password123',
    hp_company: 'EvilCorp',
  });
  assert.equal(loginBot.status, 403);
  assert.equal(loginBot.body.code, 'BOT_DETECTED');

  // Empty honeypot field (normal human user) passes cleanly
  const humanReg = await request(app).post('/api/auth/register').send({
    email: 'human@shop.local',
    password: 'password123',
    fullName: 'Nguyen Van A',
    website_url: '',
  });
  assert.equal(humanReg.status, 201);
});

test('[OWASP A04/A05 - WAF Scanner Tarpit] Chặn công cụ quét lỗ hổng (sqlmap, Nikto, Nmap) với mã 403', async () => {
  for (const ua of ['sqlmap/1.7.8#stable', 'Mozilla/5.0 (compatible; Nikto/2.1.6)', 'Nmap Scripting Engine']) {
    const res = await request(app).get('/api/products').set('User-Agent', ua);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'SCANNER_BLOCKED');
  }

  // Normal browser User-Agent passes cleanly
  const normal = await request(app)
    .get('/api/products')
    .set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0');
  assert.equal(normal.status, 200);
});

test('[OWASP A02 - WAF DLP / Thuật toán Luhn] Phát hiện và chặn lộ số thẻ Visa/Mastercard hợp lệ (403)', async () => {
  assert.equal(isValidLuhn('4532015112830366'), true);
  assert.equal(isValidLuhn('4532015112830367'), false);
  assert.equal(containsValidCreditCard('So the: 4532-0151-1283-0366'), true);
  assert.equal(containsValidCreditCard('Timestamp: 1795282798953'), false);

  // If a review accidentally leaks a valid Luhn Visa PAN, DLP blocks the outgoing response with 403
  const { agent, user } = await loginAs();
  const p = await createProduct();
  const order = await placeOrder(user, [[p, 1]]);
  await Order.updateOne({ _id: order._id }, { status: 'delivered', deliveredAt: new Date() });

  const leakRes = await agent.post(`/api/products/${p._id}/reviews`).send({
    rating: 5,
    comment: 'The cua toi la 4532 0151 1283 0366 hay lien he',
  });
  assert.equal(leakRes.status, 403);
  assert.equal(leakRes.body.code, 'DLP_LEAKAGE_BLOCKED');
});

test('[OWASP A04/A07 - WAF Rate Limiter] Giới hạn brute-force đăng nhập /api/auth/login trả mã 429', async () => {
  const limitedApp = createApp({ enableRateLimit: true, tarpitMs: 0 });
  let lastRes;
  for (let i = 0; i < 16; i += 1) {
    lastRes = await request(limitedApp)
      .post('/api/auth/login')
      .send({ email: 'nobody@test.local', password: 'wrongpassword' });
  }
  assert.equal(lastRes.status, 429);
  assert.equal(lastRes.body.code, 'TOO_MANY_REQUESTS');
  assert.ok(lastRes.headers['retry-after']);

  // Đường dẫn tương đương dùng cùng hạn mức, các endpoint khác độc lập.
  await request(limitedApp).post('/api/auth/LOGIN/?view=1').send({}).expect(429);
  for (const path of ['/api/auth/register', '/api/auth/2fa/verify-login', '/api/promotions/validate']) {
    const response = await request(limitedApp).post(path).send({});
    assert.ok([400, 401].includes(response.status));
  }
});

// Kiểm tra cấu hình ngay khi tạo limiter.
test('Limiter từ chối maxKeys không phải số nguyên dương an toàn', () => {
  for (const maxKeys of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '10', null]) {
    assert.throws(() => createRateLimiter({ maxKeys }), RangeError);
  }
});

// Kiểm tra middleware gắn trực tiếp ở đường dẫn gốc.
test('Limiter dùng chung bộ đếm khi baseUrl thiếu hoặc rỗng', () => {
  const limiter = createRateLimiter({ max: 1 });
  const req = { ip: 'A', path: '/api/auth/login' };
  const res = new Map();
  res.setHeader = res.set;
  assert.equal(limiter(req, res, error => error), undefined);
  const blocked = limiter({ ...req, baseUrl: '' }, res, error => error);
  assert.equal(blocked.code, 'TOO_MANY_REQUESTS');
});

// Kiểm tra sức chứa, IP độc lập và thu hồi khóa không truy cập lại.
test('Limiter giữ khóa còn hạn, nhận khóa mới ngay khi có chỗ', () => {
  let now = 0;
  const limiter = createRateLimiter({ max: 2, windowMs: 3000, maxKeys: 2, nowFn: () => now });

  // Gọi middleware với đồng hồ giả và ghi nhận thời gian chờ.
  function hit(ip) {
    const res = new Map();
    res.setHeader = res.set;
    const result = limiter({ ip, baseUrl: '/api/auth/login', path: '/' }, res, error => error);
    return [result?.code, res.get('Retry-After')];
  }

  const accepted = [undefined, undefined];
  assert.deepEqual(hit('A'), accepted);
  now = 1000;
  assert.deepEqual(hit('B'), accepted);
  assert.deepEqual(hit('C'), ['TOO_MANY_REQUESTS', '2']);
  assert.deepEqual(hit('B'), accepted);
  now = 3000;
  assert.deepEqual(hit('C'), accepted);
  assert.deepEqual(hit('B'), ['TOO_MANY_REQUESTS', '1']);
  now = 4000;
  assert.deepEqual(hit('B'), accepted);
});
