import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, setup, resetDb, teardown, createUser, loginAs } from './helpers.js';

before(setup);
beforeEach(resetDb);
after(teardown);

const valid = { email: 'An@Example.com', password: 'password123', fullName: 'Nguyễn An' };

test('[OWASP A02/A07 - Xác thực] Đăng ký tạo tài khoản customer, đặt cookie HttpOnly và không lộ passwordHash', async () => {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send(valid);
  assert.equal(res.status, 201);
  assert.equal(res.body.email, 'an@example.com');
  assert.equal(res.body.role, 'customer');
  assert.equal(res.body.passwordHash, undefined);
  assert.match(res.headers['set-cookie'][0], /token=.*HttpOnly/i);
  const me = await agent.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.email, 'an@example.com');
});

test('[OWASP A01 - Chống leo thang quyền] Đăng ký bỏ qua field role=admin từ client, luôn ép về customer', async () => {
  const res = await request(app).post('/api/auth/register').send({ ...valid, role: 'admin' });
  assert.equal(res.status, 201);
  assert.equal(res.body.role, 'customer');
});

test('[OWASP A07 - Xác thực] Từ chối đăng ký trùng email (không phân biệt chữ hoa/thường)', async () => {
  await request(app).post('/api/auth/register').send(valid);
  const res = await request(app).post('/api/auth/register').send({ ...valid, email: 'an@example.COM' });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'EMAIL_TAKEN');
});

test('[OWASP A07 - Chính sách mật khẩu] Từ chối mật khẩu ngắn dưới 8 ký tự khi đăng ký', async () => {
  const res = await request(app).post('/api/auth/register').send({ ...valid, password: 'short' });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'VALIDATION');
  assert.ok(res.body.fieldErrors.password);
});

test('[OWASP A07 - Xác thực] Đăng nhập cấp cookie HttpOnly và truy cập được /api/auth/me', async () => {
  const { email, password } = await createUser();
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password });
  assert.equal(res.status, 200);
  assert.match(res.headers['set-cookie'][0], /token=.*HttpOnly/i);
  const me = await agent.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.email, email);
});

test('[OWASP A07 - Xác thực] Đăng nhập sai mật khẩu bị từ chối với mã 401 INVALID_CREDENTIALS', async () => {
  const { email } = await createUser();
  const res = await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' });
  assert.equal(res.status, 401);
  assert.equal(res.body.code, 'INVALID_CREDENTIALS');
});

test('[OWASP A01/A07 - Tài khoản bị khóa] Từ chối đăng nhập tài khoản đã bị khóa (403 ACCOUNT_LOCKED)', async () => {
  const { email, password } = await createUser({ isActive: false });
  const res = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'ACCOUNT_LOCKED');
});

test('[OWASP A01/A07 - Xác thực] Truy cập /api/auth/me khi chưa đăng nhập bị chặn 401', async () => {
  const res = await request(app).get('/api/auth/me');
  assert.equal(res.status, 401);
});

test('[OWASP A01/A07 - Kiểm tra phiên] Phiên JWT đang hoạt động bị chặn 401 ngay khi tài khoản bị khóa', async () => {
  const { agent, user } = await loginAs();
  user.isActive = false;
  await user.save();
  const res = await agent.get('/api/auth/me');
  assert.equal(res.status, 401);
});

test('[OWASP A07 - Đăng xuất] Logout xóa cookie phiên và chặn gọi lại /api/auth/me (401)', async () => {
  const { agent } = await loginAs();
  await agent.post('/api/auth/logout').expect(204);
  const res = await agent.get('/api/auth/me');
  assert.equal(res.status, 401);
});

// Kiểm tra họ tên sau khi bỏ thẻ và giữ nguyên mật khẩu.
test('Đăng ký giữ tên tiếng Việt và từ chối tên chỉ có thẻ', async () => {
  await request(app).post('/api/auth/register').send({ ...valid, fullName: '<b></b>' }).expect(400);
  const password = '<b>password123</b>';
  const res = await request(app).post('/api/auth/register')
    .send({ ...valid, password, fullName: ' <b>Nguyễn An</b> ' }).expect(201);
  assert.equal(res.body.fullName, 'Nguyễn An');
  await request(app).post('/api/auth/login').send({ email: valid.email, password }).expect(200);
});
