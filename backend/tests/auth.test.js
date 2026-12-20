// Kiểm thử xác thực và quản lý phiên người dùng.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { SignJWT } from 'jose';
import { config } from '../src/config.js';
import { matchesVersion, signToken, signTwoFactorTempToken } from '../src/lib/auth.js';
import { User } from '../src/models/User.js';
import { app, setup, resetDb, teardown, createUser, loginAs } from './helpers.js';

before(setup);
beforeEach(resetDb);
after(teardown);

const changePath = '/api/auth/change-password';
const passwords = { currentPassword: 'password123', newPassword: ' Mới 123 ' };

// Từ chối ký cả hai loại token khi phiên bản bị lỗi.
test('Không ký phiên chính hoặc phiên 2FA với phiên bản sai', async function rejectInvalidVersion() {
  // Kiểm tra cả giá trị rỗng, sai kiểu và ngoài miền hợp lệ.
  for (const tokenVersion of [null, '0', false, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const user = { _id: 'test', role: 'customer', tokenVersion };
    await assert.rejects(signToken(user), /Invalid token version/);
    await assert.rejects(signTwoFactorTempToken(user), /Invalid token version/);
  }
});

// Kiểm tra dữ liệu sai không làm thay đổi phiên.
test('Đổi mật khẩu yêu cầu đăng nhập, đúng mật khẩu cũ và mật khẩu mới hợp lệ', async () => {
  await request(app).post(changePath).send(passwords).expect(401);
  const { agent, user } = await loginAs();
  const cases = [
    [{ currentPassword: '' }, 400, 'VALIDATION'],
    [{ newPassword: '1234567' }, 400, 'VALIDATION'],
    [{ extra: true }, 400, 'VALIDATION'],
    [{ currentPassword: 'sai' }, 401, 'INVALID_CREDENTIALS'],
    [{ newPassword: passwords.currentPassword }, 400, 'PASSWORD_UNCHANGED'],
  ];
  for (const [fields, status, code] of cases) {
    const result = await agent.post(changePath).send({ ...passwords, ...fields }).expect(status);
    assert.equal(result.body.code, code);
    assert.equal(result.headers['set-cookie'], undefined);
  }
  const stored = await User.findById(user._id);
  assert.equal(stored.passwordHash, user.passwordHash);
  assert.equal(stored.tokenVersion, 0);
  await agent.get('/api/auth/me').expect(200);
});

// Xác minh phiên thay thế và thu hồi cả hai cookie cũ.
test('Đổi mật khẩu giữ thiết bị hiện tại, thu hồi phiên trước và giữ nguyên khoảng trắng', async () => {
  const { user } = await createUser();
  const agent = request.agent(app);
  const login = { email: user.email, password: passwords.currentPassword };
  const first = await agent.post('/api/auth/login').send(login).expect(200);
  const other = request.agent(app);
  await other.post('/api/auth/login').send(login).expect(200);
  const changed = await agent.post(changePath).send(passwords).expect(200);
  assert.deepEqual(Object.keys(changed.body), ['message']);
  assert.match(changed.headers['set-cookie'][0], /HttpOnly/);
  const profile = await agent.get('/api/auth/me').expect(200);
  assert.equal(profile.body.tokenVersion, undefined);
  assert.equal(profile.body.passwordHash, undefined);
  const previous = first.headers['set-cookie'][0].split(';')[0];
  await request(app).get('/api/auth/me').set('Cookie', previous).expect(401);
  await other.get('/api/auth/me').expect(401);
  await request(app).post('/api/auth/login').send(login).expect(401);
  await request(app).post('/api/auth/login').send({ ...login, password: passwords.newPassword }).expect(200);
  assert.equal((await User.findById(user._id)).tokenVersion, 1);
});

// Mô phỏng tài khoản và JWT được tạo trước khi thêm phiên bản.
test('Phiên thiếu phiên bản chỉ hợp lệ trước lần đổi mật khẩu đầu tiên', async () => {
  const { user } = await createUser();
  await User.collection.updateOne({ _id: user._id }, { $unset: { tokenVersion: 1 } });
  const legacy = await new SignJWT({ role: user.role }).setSubject(String(user._id))
    .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('5m')
    .sign(new TextEncoder().encode(config.jwtSecret));
  const cookie = 'token=' + legacy;
  await request(app).get('/api/auth/me').set('Cookie', cookie).expect(200);
  await request(app).post(changePath).set('Cookie', cookie).send(passwords).expect(200);
  await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401);
  assert.equal((await User.findById(user._id)).tokenVersion, 1);
  // Giá trị sai kiểu không được coi như phiên bản bị thiếu.
  for (const tokenVersion of [null, '0', false, -1, 1.5]) {
    assert.equal(matchesVersion({ tokenVersion }, {}), false);
    assert.equal(matchesVersion({}, { tokenVersion }), false);
  }
});

// Kiểm tra hai yêu cầu cùng dùng một phiên ban đầu.
test('Chỉ một yêu cầu đổi mật khẩu đồng thời được ghi', async () => {
  const { agent, user } = await loginAs();
  const results = await Promise.all([
    agent.post(changePath).send(passwords),
    agent.post(changePath).send({ ...passwords, newPassword: 'Khác 12345' }),
  ]);
  const failed = results.find(result => result.status !== 200);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  assert.equal(failed.status, 409);
  assert.equal(failed.body.code, 'PASSWORD_CHANGED');
  assert.equal(failed.headers['set-cookie'], undefined);
  assert.equal((await User.findById(user._id)).tokenVersion, 1);
});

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

// Kiểm thử đầy đủ luồng CRUD, giới hạn 5, validate bảo mật và chống IDOR cho sổ địa chỉ
test('Sổ địa chỉ: chặn chưa đăng nhập, tự động đặt mặc định và giới hạn tối đa 5 địa chỉ', async () => {
  const sample = {
    label: 'Nhà riêng',
    fullName: 'Nguyễn Minh An',
    phone: '0912345678',
    address: '123 Cầu Giấy, Hà Nội',
  };

  await request(app).post('/api/auth/addresses').send(sample).expect(401);

  const { agent } = await loginAs();
  // Địa chỉ đầu tiên tự động thành mặc định
  const first = await agent.post('/api/auth/addresses').send(sample).expect(201);
  assert.equal(first.body.addresses.length, 1);
  assert.equal(first.body.addresses[0].isDefault, true);
  assert.equal(first.body.addresses[0].label, 'Nhà riêng');

  // Địa chỉ thứ 2 có isDefault: true sẽ thay thế cờ mặc định của địa chỉ đầu
  const second = await agent.post('/api/auth/addresses').send({
    ...sample,
    label: 'Văn phòng',
    address: '45 Lê Lợi, Quận 1, TP.HCM',
    isDefault: true,
  }).expect(201);
  assert.equal(second.body.addresses.length, 2);
  assert.equal(second.body.addresses[0].isDefault, false);
  assert.equal(second.body.addresses[1].isDefault, true);

  // Thêm đủ 5 địa chỉ hợp lệ
  for (let idx = 3; idx <= 5; idx += 1) {
    await agent.post('/api/auth/addresses').send({
      ...sample,
      label: `Địa chỉ ${idx}`,
      address: `${idx}0 Nguyễn Huệ, Đà Nẵng`,
    }).expect(201);
  }

  // Địa chỉ thứ 6 phải bị chặn với 400 ADDRESS_LIMIT_REACHED
  const overflow = await agent.post('/api/auth/addresses').send({
    ...sample,
    address: '999 Quang Trung, Hà Nội',
  }).expect(400);
  assert.equal(overflow.body.code, 'ADDRESS_LIMIT_REACHED');
});

test('Sổ địa chỉ: từ chối XSS, SQLi, SĐT sai, địa chỉ ngắn và trường ngoài danh sách', async () => {
  const { agent } = await loginAs();
  const base = {
    label: 'Nhà riêng',
    fullName: 'Nguyễn An',
    phone: '0912345678',
    address: '123 Đường Láng, Hà Nội',
  };

  const invalidPayloads = [
    { ...base, fullName: '<script>alert(1)</script>' },
    { ...base, address: '123 Láng; DROP TABLE users;--' },
    { ...base, address: '<b>123 Đường Láng</b>' },
    { ...base, label: 'Nhà <img src=x>' },
    { ...base, phone: '12345' },
    { ...base, address: 'HN' },
    { ...base, role: 'admin' },
  ];

  for (const payload of invalidPayloads) {
    const res = await agent.post('/api/auth/addresses').send(payload).expect(400);
    assert.equal(res.body.code, 'VALIDATION');
  }
});

test('Sổ địa chỉ: sửa, đặt mặc định, xóa tự đôn mặc định và chống IDOR giữa người dùng', async () => {
  const userA = await loginAs();
  const userB = await loginAs();

  const added1 = await userA.agent.post('/api/auth/addresses').send({
    label: 'Nhà riêng',
    fullName: 'Khách A1',
    phone: '0912345678',
    address: '10 Xuân Thủy, Cầu Giấy, Hà Nội',
  }).expect(201);
  const addr1Id = added1.body.addresses[0].id;

  const added2 = await userA.agent.post('/api/auth/addresses').send({
    label: 'Công ty',
    fullName: 'Khách A2',
    phone: '+84987654321',
    address: '20 Duy Tân, Cầu Giấy, Hà Nội',
  }).expect(201);
  const addr2Id = added2.body.addresses[1].id;

  // Cập nhật nội dung địa chỉ 2
  const edited = await userA.agent.patch(`/api/auth/addresses/${addr2Id}`).send({
    fullName: 'Khách A2 Mới',
    label: 'Văn phòng',
  }).expect(200);
  const editedItem = edited.body.addresses.find((item) => item.id === addr2Id);
  assert.equal(editedItem.fullName, 'Khách A2 Mới');
  assert.equal(editedItem.label, 'Văn phòng');

  // Chuyển mặc định sang địa chỉ 2
  const defaulted = await userA.agent.patch(`/api/auth/addresses/${addr2Id}/default`).expect(200);
  assert.equal(defaulted.body.addresses.find((item) => item.id === addr1Id).isDefault, false);
  assert.equal(defaulted.body.addresses.find((item) => item.id === addr2Id).isDefault, true);

  // Chặn IDOR và ID sai định dạng bằng 404 ADDRESS_NOT_FOUND
  const badId = await userA.agent.delete('/api/auth/addresses/not-an-id').expect(404);
  assert.equal(badId.body.code, 'ADDRESS_NOT_FOUND');
  const idorPatch = await userB.agent.patch(`/api/auth/addresses/${addr2Id}`).send({ label: 'Hack' }).expect(404);
  assert.equal(idorPatch.body.code, 'ADDRESS_NOT_FOUND');
  const idorDefault = await userB.agent.patch(`/api/auth/addresses/${addr2Id}/default`).expect(404);
  assert.equal(idorDefault.body.code, 'ADDRESS_NOT_FOUND');
  const idorDelete = await userB.agent.delete(`/api/auth/addresses/${addr2Id}`).expect(404);
  assert.equal(idorDelete.body.code, 'ADDRESS_NOT_FOUND');

  // Xóa địa chỉ đang mặc định (addr2) sẽ tự đôn addr1 thành mặc định
  const afterDelete = await userA.agent.delete(`/api/auth/addresses/${addr2Id}`).expect(200);
  assert.equal(afterDelete.body.addresses.length, 1);
  assert.equal(afterDelete.body.addresses[0].id, addr1Id);
  assert.equal(afterDelete.body.addresses[0].isDefault, true);
});
