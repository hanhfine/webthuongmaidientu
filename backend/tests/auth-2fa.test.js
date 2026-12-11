// Bộ kiểm thử xác thực 2 bước (2FA - TOTP) cho luồng thiết lập, đăng nhập và tắt 2FA
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app, setup, resetDb, teardown, loginAs } from './helpers.js';
import { generateTotpCode } from '../src/lib/totp.js';

before(setup);
beforeEach(resetDb);
after(teardown);

test('[OWASP A07 - 2FA] Thiết lập, kích hoạt 2FA, đăng nhập 2 bước và không lộ secret', async () => {
  const password = 'password123';
  const { agent, user } = await loginAs({ password });
  const email = user.email;

  // Khởi tạo khóa thiết lập 2FA
  const setupRes = await agent.post('/api/auth/2fa/setup');
  assert.equal(setupRes.status, 200);
  assert.ok(setupRes.body.secret);
  assert.match(setupRes.body.otpauthUrl, /^otpauth:\/\/totp\//);

  // Từ chối kích hoạt khi nhập mã sai
  const badVerify = await agent.post('/api/auth/2fa/verify-setup').send({ code: '000000' });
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
    .send({ tempToken: step1.body.tempToken, code: '000000' });
  assert.equal(badStep2.status, 401);
  assert.equal(badStep2.body.code, 'INVALID_TWO_FACTOR_CODE');

  // Hoàn tất đăng nhập bước 2 với mã TOTP đúng và cấp cookie HttpOnly
  const step2Code = generateTotpCode(setupRes.body.secret);
  const step2 = await loginAgent
    .post('/api/auth/2fa/verify-login')
    .send({ tempToken: step1.body.tempToken, code: step2Code });
  assert.equal(step2.status, 200);
  assert.equal(step2.body.email, email);
  assert.equal(step2.body.twoFactorEnabled, true);
  assert.match(step2.headers['set-cookie'][0], /token=.*HttpOnly/i);

  const meRes = await loginAgent.get('/api/auth/me');
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.twoFactorEnabled, true);
});

test('[OWASP A07 - 2FA] Tắt 2FA yêu cầu đúng mật khẩu và mã OTP hiện tại', async () => {
  const password = 'password123';
  const { agent, user } = await loginAs({ password });
  const email = user.email;

  const setupRes = await agent.post('/api/auth/2fa/setup');
  const secret = setupRes.body.secret;
  await agent.post('/api/auth/2fa/verify-setup').send({ code: generateTotpCode(secret) }).expect(200);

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

  // Sau khi tắt 2FA, đăng nhập trở lại bình thường 1 bước
  const normalLogin = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(normalLogin.status, 200);
  assert.equal(normalLogin.body.requiresTwoFactor, undefined);
  assert.match(normalLogin.headers['set-cookie'][0], /token=.*HttpOnly/i);
});
