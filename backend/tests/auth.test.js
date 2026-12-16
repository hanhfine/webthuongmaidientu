import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { User } from '../src/models/User.js';
import { app, setup, resetDb, teardown, createUser, loginAs } from './helpers.js';

before(setup);
beforeEach(resetDb);
after(teardown);

// Kiểm tra cập nhật một phần và xóa số trên tài khoản cũ.
test('Hồ sơ giữ trường không gửi, làm sạch tên và xóa số bằng null', async () => {
  const { agent, user } = await loginAs();
  const path = '/api/auth/me';
  await User.updateOne({ _id: user._id }, { phone: 'legacy' });
  const name = await agent.patch(path).send({ fullName: ' <b>Nguyễn Hà</b> ' }).expect(200);
  assert.equal(name.body.phone, 'legacy');
  assert.equal(name.body.fullName, 'Nguyễn Hà');
  const phone = await agent.patch(path).send({ phone: ' +84901234567 ' }).expect(200);
  assert.equal(phone.body.phone, '+84901234567');
  assert.equal(phone.body.fullName, name.body.fullName);
  const both = await agent.patch(path).send({ fullName: 'Hà An', phone: '0901234567' }).expect(200);
  assert.equal(both.body.fullName, 'Hà An');
  assert.equal(both.body.phone, '0901234567');
  assert.deepEqual((await agent.get(path)).body, both.body);
  const cleared = await agent.patch(path).send({ phone: null }).expect(200);
  assert.equal(cleared.body.phone, undefined);
  assert.deepEqual((await agent.get(path)).body, cleared.body);
  assert.equal(cleared.body.passwordHash, undefined);
  assert.equal(cleared.body.twoFactorSecret, undefined);
  assert.equal((await User.findById(user._id)).phone, undefined);

  // Kiểm tra đầu số 84 và đổi tên cùng lúc với xóa số.
  const international = await agent.patch(path).send({ phone: '84901234567' }).expect(200);
  assert.equal(international.body.phone, '84901234567');
  const updated = await agent.patch(path).send({ fullName: 'Hà Mai', phone: null }).expect(200);
  assert.equal(updated.body.fullName, 'Hà Mai');
  assert.equal(updated.body.phone, undefined);
  assert.deepEqual((await agent.get(path).expect(200)).body, updated.body);
});

// Kiểm tra giới hạn quyền ghi và dữ liệu không hợp lệ.
test('Hồ sơ từ chối trường ngoài danh sách, tên rỗng và số sai', async () => {
  const path = '/api/auth/me';
  await request(app).patch(path).send({ fullName: 'An' }).expect(401);
  const { agent, user } = await loginAs();
  for (const data of [{}, { fullName: '<i></i>' }, { phone: '' }, { phone: '123' }]) {
    await agent.patch(path).send(data).expect(400);
  }
  for (const field of ['userId', 'role', 'email', 'isActive', 'passwordHash', 'twoFactorEnabled']) {
    await agent.patch(path).send({ fullName: 'An', [field]: 'other' }).expect(400);
  }
  const stored = await User.findById(user._id);
  assert.equal(stored.fullName, user.fullName);
  assert.equal(stored.role, user.role);
  assert.equal(stored.passwordHash, user.passwordHash);
  assert.equal(stored.twoFactorEnabled, false);
});

const valid = { email: 'An@Example.com', password: 'password123', fullName: 'Nguyễn An' };

// Kiểm tra giới hạn tên sau khi bỏ thẻ HTML ở cả hai API.
test('Đăng ký và cập nhật hồ sơ nhận tên 100 ký tự, từ chối 101 ký tự', async () => {
  const agent = request.agent(app);
  const fullName = 'A'.repeat(100);
  const tooLong = fullName + 'B';
  await agent.post('/api/auth/register').send({ ...valid, fullName: tooLong }).expect(400);
  const registered = await agent.post('/api/auth/register')
    .send({ ...valid, fullName: '<b>' + fullName + '</b>' }).expect(201);
  assert.equal(registered.body.fullName, fullName);
  const newName = 'B'.repeat(100);
  const updated = await agent.patch('/api/auth/me').send({ fullName: newName }).expect(200);
  assert.equal(updated.body.fullName, newName);
  await agent.patch('/api/auth/me').send({ fullName: tooLong }).expect(400);
});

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
