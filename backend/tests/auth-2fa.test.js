// Bộ kiểm thử xác thực 2 bước (2FA - TOTP) cho luồng thiết lập, đăng nhập và tắt 2FA
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, setup, resetDb, teardown, loginAs } from './helpers.js';
import { User } from '../src/models/User.js';
import { generateTotpCode, verifyTotpCode } from '../src/lib/totp.js';

// Chọn mã sai chắc chắn nằm ngoài ba bước được chấp nhận.
function invalidCode(secret) {
  for (const code of ['000000', '111111', '222222', '333333']) {
    if (verifyTotpCode(secret, code) === null) return code;
  }
}

before(setup);
beforeEach(resetDb);
after(teardown);

// Đổi mật khẩu sau khi đọc tài khoản nhưng trước khi ghi bước OTP.
test('Đổi mật khẩu chặn phiên 2FA đang xác nhận và giữ khóa cho lần đăng nhập mới', async (t) => {
  const { agent, user } = await loginAs();
  const setupResult = await agent.post('/api/auth/2fa/setup').expect(200);
  const secret = setupResult.body.secret;
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(secret) }).expect(200);
  const login = { email: user.email, password: 'password123' };
  const pending = await request(app).post('/api/auth/login').send(login).expect(200);
  const nextStep = now + 30000;
  t.mock.method(Date, 'now', () => nextStep);
  const code = generateTotpCode(secret);
  const verifyPath = '/api/auth/2fa/verify-login';
  const attempt = { tempToken: pending.body.tempToken, code };
  const passwords = { currentPassword: login.password, newPassword: 'newPassword123' };

  // Chèn yêu cầu đổi mật khẩu ngay trước lệnh ghi OTP thật trên MongoDB.
  const original = User.findOneAndUpdate;
  t.mock.method(User, 'findOneAndUpdate', async function changeBeforeWrite(...args) {
    await agent.post('/api/auth/change-password').send(passwords).expect(200);
    return original.apply(this, args);
  }, { times: 1 });
  const rejected = await request(app).post(verifyPath).send(attempt).expect(401);
  assert.equal(rejected.headers['set-cookie'], undefined);
  const expired = await request(app).post(verifyPath).send(attempt).expect(401);
  assert.equal(expired.body.code, 'INVALID_TWO_FACTOR_SESSION');
  const profile = await agent.get('/api/auth/me').expect(200);
  assert.equal(profile.body.twoFactorEnabled, true);

  // Phiên mới dùng được chính mã chưa bị tiêu thụ.
  const fresh = await request(app).post('/api/auth/login')
    .send({ email: user.email, password: passwords.newPassword }).expect(200);
  const device = request.agent(app);
  await device.post(verifyPath).send({ tempToken: fresh.body.tempToken, code }).expect(200);
  await device.get('/api/auth/me').expect(200);
});

test('[OWASP A07 - 2FA] Thiết lập, kích hoạt 2FA, đăng nhập 2 bước và không lộ secret', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const password = 'password123';
  const { agent, user } = await loginAs({ password });
  const email = user.email;

  // Khởi tạo khóa thiết lập 2FA
  const setupRes = await agent.post('/api/auth/2fa/setup');
  assert.equal(setupRes.status, 200);
  assert.ok(setupRes.body.secret);
  assert.match(setupRes.body.otpauthUrl, /^otpauth:\/\/totp\//);

  // Từ chối kích hoạt khi nhập mã sai
  const badVerify = await agent.post('/api/auth/2fa/verify-setup').send({ code: invalidCode(setupRes.body.secret) });
  assert.equal(badVerify.status, 400);
  assert.equal(badVerify.body.code, 'INVALID_TWO_FACTOR_CODE');

  // Kích hoạt thành công với mã TOTP hợp lệ
  const validCode = generateTotpCode(setupRes.body.secret);
  const okVerify = await agent.post('/api/auth/2fa/verify-setup').send({ code: validCode });
  assert.equal(okVerify.status, 200);
  assert.equal(okVerify.body.twoFactorEnabled, true);
  assert.equal(okVerify.body.twoFactorSecret, undefined);
  assert.equal(okVerify.body.twoFactorTempSecret, undefined);

  // Đăng nhập trên phiên mới phải yêu cầu bước 2FA và chưa cấp cookie phiên chính
  const loginAgent = request.agent(app);
  const step1 = await loginAgent.post('/api/auth/login').send({ email, password });
  assert.equal(step1.status, 200);
  assert.equal(step1.body.requiresTwoFactor, true);
  assert.ok(step1.body.tempToken);
  assert.equal(step1.headers['set-cookie'], undefined);

  // Chặn dùng tempToken làm cookie token để vượt bước 2FA
  const bypassAttempt = await request(app)
    .get('/api/auth/me')
    .set('Cookie', `token=${step1.body.tempToken}`);
  assert.equal(bypassAttempt.status, 401);

  // Từ chối mã OTP sai ở bước đăng nhập thứ hai
  const badStep2 = await loginAgent
    .post('/api/auth/2fa/verify-login')
    .send({ tempToken: step1.body.tempToken, code: invalidCode(setupRes.body.secret) });
  assert.equal(badStep2.status, 401);
  assert.equal(badStep2.body.code, 'INVALID_TWO_FACTOR_CODE');

  // Hoàn tất đăng nhập bước 2 với mã TOTP đúng và cấp cookie HttpOnly
  // Mã kích hoạt không thể dùng để đăng nhập.
  const replay = await loginAgent.post('/api/auth/2fa/verify-login')
    .send({ tempToken: step1.body.tempToken, code: validCode }).expect(401);
  assert.equal(replay.headers['set-cookie'], undefined);
  now += 30_000;
  const step2Code = generateTotpCode(setupRes.body.secret);
  const step2 = await loginAgent
    .post('/api/auth/2fa/verify-login')
    .send({ tempToken: step1.body.tempToken, code: step2Code });
  assert.equal(step2.status, 200);
  assert.equal(step2.body.twoFactorLastStep, undefined);
  assert.equal(step2.body.email, email);
  assert.equal(step2.body.twoFactorEnabled, true);
  assert.match(step2.headers['set-cookie'][0], /token=.*HttpOnly/i);

  const meRes = await loginAgent.get('/api/auth/me');
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.twoFactorEnabled, true);
});

test('[OWASP A07 - 2FA] Tắt 2FA yêu cầu đúng mật khẩu và mã OTP hiện tại', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const password = 'password123';
  const { agent, user } = await loginAs({ password });
  const email = user.email;

  const setupRes = await agent.post('/api/auth/2fa/setup');
  const secret = setupRes.body.secret;
  await agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(secret) }).expect(200);

  // Mã kích hoạt không thể dùng lại để tắt 2FA.
  await agent.post('/api/auth/2fa/disable').send({ password, code: generateTotpCode(secret) }).expect(400);
  now += 30_000;

  // Sai mật khẩu bị từ chối
  const badPass = await agent
    .post('/api/auth/2fa/disable')
    .send({ password: 'wrong-password', code: generateTotpCode(secret) });
  assert.equal(badPass.status, 401);

  // Đúng mật khẩu và mã OTP thì tắt 2FA thành công
  const disableRes = await agent
    .post('/api/auth/2fa/disable')
    .send({ password, code: generateTotpCode(secret) });
  assert.equal(disableRes.status, 200);
  assert.equal(disableRes.body.twoFactorEnabled, false);
  assert.equal((await User.findById(user._id)).twoFactorLastStep, Math.floor(now / 30_000));

  // Sau khi tắt 2FA, đăng nhập trở lại bình thường 1 bước
  const normalLogin = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(normalLogin.status, 200);
  assert.equal(normalLogin.body.requiresTwoFactor, undefined);
  assert.match(normalLogin.headers['set-cookie'][0], /token=.*HttpOnly/i);

  // Bật lại ngay bằng khóa mới và kiểm tra bước vừa dùng.
  const next = await agent.post('/api/auth/2fa/setup').expect(200);
  const code = generateTotpCode(next.body.secret);
  await agent.post('/api/auth/2fa/verify-setup').send({ code }).expect(200);
  await agent.post('/api/auth/2fa/disable').send({ password, code }).expect(400);
});

// Kiểm tra cạnh tranh khi kích hoạt và khi đăng nhập.
test('Mỗi bước TOTP chỉ cho một yêu cầu thành công', async (t) => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const password = 'password123';
  const { user, agent } = await loginAs({ password });
  const setup = await agent.post('/api/auth/2fa/setup').expect(200);
  const secret = setup.body.secret;
  const code = generateTotpCode(secret, now - 30_000);
  const setupPath = '/api/auth/2fa/verify-setup';
  const activated = await Promise.all([agent.post(setupPath).send({ code }), agent.post(setupPath).send({ code })]);
  assert.deepEqual(activated.map(res => res.status).sort(), [200, 400]);
  assert.equal((await User.findById(user._id)).twoFactorLastStep, Math.floor(now / 30_000) - 1);

  // Mô phỏng tài khoản cũ chưa có trường lưu bước.
  await User.updateOne({ _id: user._id }, { $unset: { twoFactorLastStep: 1 } });
  const login = await request(app).post('/api/auth/login').send({ email: user.email, password }).expect(200);
  const tempToken = login.body.tempToken;
  const path = '/api/auth/2fa/verify-login';
  const next = { tempToken, code: generateTotpCode(secret, now + 30_000) };
  const responses = await Promise.all([request(app).post(path).send(next), request(app).post(path).send(next)]);
  assert.deepEqual(responses.map(res => res.status).sort(), [200, 401]);
  assert.equal(responses.filter(res => res.headers['set-cookie']).length, 1);

  // Bước cũ hơn và mã ngoài cửa sổ đều bị từ chối.
  await request(app).post(path).send({ tempToken, code: generateTotpCode(secret, now) }).expect(401);
  await request(app).post(path).send({ tempToken, code: generateTotpCode(secret, now + 60_000) }).expect(401);
  assert.equal((await User.findById(user._id)).twoFactorLastStep, Math.floor(now / 30_000) + 1);

  // Khóa tài khoản sau bước mật khẩu phải ngăn cấp phiên.
  await User.updateOne({ _id: user._id }, { isActive: false });
  const locked = await request(app).post(path).send(next).expect(403);
  assert.equal(locked.headers['set-cookie'], undefined);
});

// Kiểm thử hủy khóa tạm, 8 mã dự phòng, thu hồi nguyên tử và tạo lại mã dự phòng
test('[OWASP A07 - 2FA] Hủy thiết lập xóa khóa tạm, cấp 8 mã dự phòng, chống replay và tạo lại mã mới', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const password = 'password123';
  const { agent, user } = await loginAs({ password });

  // Khởi tạo rồi bấm hủy phải xóa twoFactorTempSecret và không bật 2FA
  const abortedSetup = await agent.post('/api/auth/2fa/setup').expect(200);
  assert.ok((await User.findById(user._id)).twoFactorTempSecret);
  await agent.post('/api/auth/2fa/cancel-setup').expect(200);
  const afterCancel = await User.findById(user._id);
  assert.equal(afterCancel.twoFactorTempSecret, null);
  assert.equal(afterCancel.twoFactorEnabled, false);
  await agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(abortedSetup.body.secret) }).expect(400);

  // Thiết lập lại và kích hoạt 2FA nhận đủ 8 mã dự phòng 1 lần
  const setupRes = await agent.post('/api/auth/2fa/setup').expect(200);
  const secret = setupRes.body.secret;
  const verified = await agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(secret) }).expect(200);
  assert.equal(verified.body.twoFactorEnabled, true);
  assert.equal(verified.body.recoveryCodesRemaining, 8);
  assert.equal(verified.body.twoFactorRecoveryCodes, undefined);
  assert.ok(Array.isArray(verified.body.recoveryCodes));
  assert.equal(verified.body.recoveryCodes.length, 8);
  assert.match(verified.body.recoveryCodes[0], /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

  // Đăng nhập bằng mã dự phòng đồng thời 2 request: chỉ đúng 1 request thành công
  const loginStep1 = await request(app).post('/api/auth/login').send({ email: user.email, password }).expect(200);
  const firstCode = verified.body.recoveryCodes[0];
  const race = await Promise.all([
    request(app).post('/api/auth/2fa/verify-login').send({ tempToken: loginStep1.body.tempToken, recoveryCode: firstCode }),
    request(app).post('/api/auth/2fa/verify-login').send({ tempToken: loginStep1.body.tempToken, recoveryCode: firstCode }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 401]);
  assert.equal(race.filter((r) => r.headers['set-cookie']).length, 1);

  const meAfterUse = await agent.get('/api/auth/me').expect(200);
  assert.equal(meAfterUse.body.recoveryCodesRemaining, 7);

  // Dùng lại chính mã đã tiêu thụ phải bị từ chối 401
  await request(app)
    .post('/api/auth/2fa/verify-login')
    .send({ tempToken: loginStep1.body.tempToken, recoveryCode: firstCode })
    .expect(401);

  // Tạo lại 8 mã dự phòng mới vô hiệu hóa toàn bộ bộ cũ
  now += 30_000;
  const regen = await agent
    .post('/api/auth/2fa/recovery-codes/regenerate')
    .send({ password, code: generateTotpCode(secret) })
    .expect(200);
  assert.equal(regen.body.recoveryCodes.length, 8);
  assert.equal(regen.body.recoveryCodesRemaining, 8);

  // Mã cũ (chưa từng dùng) không còn hiệu lực để tắt 2FA
  await agent
    .post('/api/auth/2fa/disable')
    .send({ password, recoveryCode: verified.body.recoveryCodes[1] })
    .expect(400);

  // Tắt 2FA bằng một mã thuộc bộ mới thành công và xóa sạch mã dự phòng
  const disabled = await agent
    .post('/api/auth/2fa/disable')
    .send({ password, recoveryCode: regen.body.recoveryCodes[0].toLowerCase().replace('-', ' ') })
    .expect(200);
  assert.equal(disabled.body.twoFactorEnabled, false);
  assert.equal(disabled.body.recoveryCodesRemaining, 0);
});
